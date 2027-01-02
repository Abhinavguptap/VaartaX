import { getRuntimeEnv } from "@/lib/runtime-env";

type CloudflareAI = {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
};

const TEXT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo";

export async function askMeetingAI(input: {
  question: string;
  title: string;
  transcript: Array<{ speakerName: string; content: string }>;
  tasks: Array<{ title: string; assignee: string; deadline: string | null; status: string }>;
  decisions: Array<{ title: string; decisionOwner: string }>;
  companyKnowledge?: Array<{ fileName: string; excerpt: string }>;
  participantName?: string;
}) {
  const context = JSON.stringify({ meeting: input.title, participant: input.participantName ?? "Meeting participant", transcript: input.transcript.slice(-160), tasks: input.tasks, decisions: input.decisions, companyKnowledge: input.companyKnowledge ?? [] });
  return cloudflareText({
    systemInstruction: "You are VaartaX's private meeting copilot. Help the signed-in participant understand and contribute to the meeting. Use the supplied meeting record and company knowledge. Cite document file names when using company knowledge. Never claim to have heard or said anything yourself. Never write assistant responses into the transcript. Distinguish confirmed facts from suggestions. If evidence is missing, say so. Keep answers concise and useful.",
    prompt: `Meeting and company context:\n${context}\n\nPrivate question from ${input.participantName ?? "the participant"}: ${input.question}`,
    maxOutputTokens: 650,
  });
}

export async function translateTranscriptToEnglish(content: string): Promise<string> {
  const cleanedContent = content.trim();
  if (!cleanedContent) return "";
  try {
    return await cloudflareText({
      systemInstruction: [
        "You are VaartaX's live transcript normalizer.",
        "Return only clear and faithful English transcript text.",
        "If the input is already English, correct only obvious speech-recognition, punctuation, and grammar errors without changing its meaning.",
        "If the input is another language, translate it into natural English.",
        "Preserve names, numbers, dates, commitments, decisions, product names, and technical terms.",
        "Do not summarize the speech or add information.",
        "Return only the corrected English transcript.",
      ].join(" "),
      prompt: cleanedContent,
      maxOutputTokens: 220,
    });
  } catch (error) {
    console.error("Transcript normalization failed:", error);
    throw new Error("English transcription is temporarily unavailable; VaartaX will retry this speech line");
  }
}

export async function detectAndTranslateText(content: string, targetLanguage = "en"): Promise<{ detectedLanguage: string; translatedText: string }> {
  const cleaned = content.trim();
  if (!cleaned) return { detectedLanguage: "unknown", translatedText: "" };
  return cloudflareJson({
    systemInstruction: "Detect the language of the supplied text and translate it faithfully into the requested target language. Preserve names, numbers, dates, commitments and technical terms. Return only the requested JSON object.",
    prompt: JSON.stringify({ text: cleaned, targetLanguage }),
    maxOutputTokens: 500,
    schema: {
      type: "object", additionalProperties: false,
      properties: { detectedLanguage: { type: "string" }, translatedText: { type: "string" } },
      required: ["detectedLanguage", "translatedText"],
    },
  });
}

const EMBEDDING_MODEL = "@cf/baai/bge-base-en-v1.5";

export async function embedMeetingText(texts: string[]): Promise<number[][]> {
  const cleaned = texts.map((value) => value.trim()).filter(Boolean);
  if (!cleaned.length) return [];
  const result = await cloudflareRun<{ data?: number[][] }>(EMBEDDING_MODEL, { text: cleaned });
  if (!Array.isArray(result.data) || result.data.length !== cleaned.length) {
    throw new Error("Cloudflare embedding model returned an unexpected vector response");
  }
  return result.data;
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (!left.length || left.length !== right.length) return 0;
  let dot = 0, leftNorm = 0, rightNorm = 0;
  for (let i = 0; i < left.length; i += 1) {
    dot += left[i] * right[i];
    leftNorm += left[i] * left[i];
    rightNorm += right[i] * right[i];
  }
  return leftNorm && rightNorm ? dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm)) : 0;
}

export type ExtractedMeetingUpdates = {
  tasks: Array<{ title: string; assignee: string; assigneeEmail: string | null; deadline: string | null; confidence: number; evidence: string }>;
  decisions: Array<{ title: string; owner: string; confidence: number; evidence: string }>;
};

export type ProcessedRecording = {
  transcript: Array<{ speaker: string; timestamp: string | null; content: string }>;
  tasks: Array<{ title: string; assignee: string; deadline: string | null; evidenceTimestamp: string | null }>;
  decisions: Array<{ title: string; owner: string; evidenceTimestamp: string | null }>;
};

type WhisperResponse = { text?: string; language?: string; segments?: Array<{ start?: number; end?: number; text?: string }> };

export async function processRecordingFile(input: { file: File; title: string; platform: string }): Promise<ProcessedRecording> {
  const audio = new Uint8Array(await input.file.arrayBuffer());
  const whisper = await cloudflareRun<WhisperResponse>(WHISPER_MODEL, {
    audio: bytesToBase64(audio),
    task: "transcribe",
    vad_filter: true,
  });
  const transcript = (whisper.segments ?? []).map((segment) => ({
    speaker: "Speaker",
    timestamp: typeof segment.start === "number" ? formatTimestamp(segment.start) : null,
    content: cleanText(segment.text),
  })).filter((segment) => segment.content);
  if (!transcript.length && cleanText(whisper.text)) transcript.push({ speaker: "Speaker", timestamp: null, content: cleanText(whisper.text) });
  if (!transcript.length) return { transcript: [], tasks: [], decisions: [] };
  const record = transcript.map((segment) => `${segment.timestamp ? `[${segment.timestamp}] ` : ""}${segment.speaker}: ${segment.content}`).join("\n").slice(0, 80_000);
  const insights = await cloudflareJson<Pick<ProcessedRecording, "tasks" | "decisions">>({
    systemInstruction: "You are VaartaX's recording analyst. Extract only explicit action commitments and confirmed decisions from the supplied transcript. Never invent names, owners, deadlines, tasks, decisions, or timestamps. Use an evidence timestamp only when it appears in the transcript. Return empty arrays when nothing qualifies.",
    prompt: `Meeting title: ${JSON.stringify(input.title)}\nPlatform: ${JSON.stringify(input.platform)}\nDetected audio language: ${whisper.language ?? "unknown"}\nTranscript:\n${record}`,
    maxOutputTokens: 2200,
    schema: recordingInsightsSchema,
  });
  return { transcript, tasks: Array.isArray(insights.tasks) ? insights.tasks : [], decisions: Array.isArray(insights.decisions) ? insights.decisions : [] };
}

export async function extractMeetingUpdates(input: {
  title: string;
  transcript: Array<{ speakerName: string; content: string }>;
  participants: Array<{ displayName: string; email: string | null }>;
  existingTasks: Array<{ title: string; assignee: string }>;
  existingDecisions: Array<{ title: string; decisionOwner: string }>;
}): Promise<ExtractedMeetingUpdates> {
  const record = JSON.stringify({ meeting: input.title, participants: input.participants, existingTasks: input.existingTasks.slice(-100), existingDecisions: input.existingDecisions.slice(-100), transcript: input.transcript.slice(-48) });
  const systemInstruction = [
      "You are VaartaX's real-time accountability extractor, acting like an experienced chief of staff.",
      "Understand intent rather than spotting keywords.",
      "Recognize natural commitments, direct assignments, accepted requests, agreed next steps, and clearly confirmed choices.",
      "Reason across adjacent turns and resolve pronouns only when unambiguous.",
      "Do not extract brainstorming, hypotheticals, unresolved questions, vague intentions, or past actions.",
      "A task requires a concrete action and a specific participant as assignee.",
      "CRITICAL SPEAKER ATTRIBUTION: every transcript line includes speakerName. When a speaker says I will, I'll, I can, I am responsible for, let me, or otherwise makes a first-person commitment, set assignee to that speaker's exact displayName from the transcript/participants. Never return I, me, myself, speaker, or an empty assignee when the first-person speaker is identifiable.",
      "Recognize direct spoken instructions such as create a task to X, add an action item to X, or assign X to me. Convert the requested action into a concise task and assign it to the requesting speaker unless another participant is explicitly named.",
      "Recognize a confirmed decision when a speaker says we decided, we agreed, approved, selected, or confirmed, but do not turn suggestions or questions into decisions.",
      "Never invent an assignee, email, deadline, task, decision, or evidence.",
      "Do not repeat an existing or near-duplicate item.",
      "Use participant emails only when the assignee name clearly matches.",
      "Write concise self-contained action and decision titles.",
      "Evidence must be a short faithful excerpt from the supplied transcript.",
      "Confidence must reflect how explicit and unambiguous the commitment is.",
    ].join(" ");
  const prompt = `Analyze this current meeting record:\n${record}`;
  const env = getRuntimeEnv();
  const parsed = env.GEMINI_API_KEY
    ? await geminiJson<ExtractedMeetingUpdates>(env.GEMINI_API_KEY, env.GEMINI_MODEL || "gemini-3.5-flash", systemInstruction, prompt)
    : await cloudflareJson<ExtractedMeetingUpdates>({ systemInstruction, prompt, maxOutputTokens: 1800, schema: extractionSchema });
  return { tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [], decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [] };
}

async function geminiJson<T>(apiKey: string, model: string, systemInstruction: string, prompt: string): Promise<T> {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 1800,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            tasks: { type: "ARRAY", items: { type: "OBJECT", properties: {
              title: { type: "STRING" }, assignee: { type: "STRING" }, assigneeEmail: { type: "STRING", nullable: true }, deadline: { type: "STRING", nullable: true }, confidence: { type: "NUMBER" }, evidence: { type: "STRING" },
            }, required: ["title", "assignee", "assigneeEmail", "deadline", "confidence", "evidence"] } },
            decisions: { type: "ARRAY", items: { type: "OBJECT", properties: {
              title: { type: "STRING" }, owner: { type: "STRING" }, confidence: { type: "NUMBER" }, evidence: { type: "STRING" },
            }, required: ["title", "owner", "confidence", "evidence"] } },
          },
          required: ["tasks", "decisions"],
        },
      },
    }),
  });
  const payload = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; error?: { message?: string } };
  if (!response.ok) throw new Error(`Gemini extraction failed (${response.status}): ${payload.error?.message ?? "request rejected"}`);
  const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim();
  if (!text) throw new Error("Gemini returned no structured meeting extraction");
  try { return JSON.parse(stripCodeFence(text)) as T; }
  catch { throw new Error("Gemini returned invalid structured meeting data"); }
}

async function cloudflareText(input: { systemInstruction: string; prompt: string; maxOutputTokens: number }): Promise<string> {
  const result = await cloudflareRun<{ response?: string }>(TEXT_MODEL, {
    messages: [{ role: "system", content: input.systemInstruction }, { role: "user", content: input.prompt }],
    max_tokens: input.maxOutputTokens,
    temperature: 0,
  });
  const response = typeof result.response === "string" ? result.response.trim() : "";
  if (!response) throw new Error("Cloudflare Workers AI returned an empty response");
  return response;
}

async function cloudflareJson<T>(input: { systemInstruction: string; prompt: string; maxOutputTokens: number; schema: Record<string, unknown> }): Promise<T> {
  const result = await cloudflareRun<{ response?: unknown }>(TEXT_MODEL, {
    messages: [{ role: "system", content: input.systemInstruction }, { role: "user", content: input.prompt }],
    max_tokens: input.maxOutputTokens,
    temperature: 0,
    response_format: { type: "json_schema", json_schema: input.schema },
  });
  const value = result.response;
  if (value && typeof value === "object") return value as T;
  if (typeof value === "string") {
    try { return JSON.parse(stripCodeFence(value)) as T; }
    catch { throw new Error("Cloudflare AI returned invalid structured data"); }
  }
  throw new Error("Cloudflare AI returned an empty structured response");
}

async function cloudflareRun<T>(model: string, input: Record<string, unknown>): Promise<T> {
  const ai = getRuntimeEnv().AI;
  if (!ai) throw new AiNotConfiguredError();
  try {
    return await ai.run(model, input) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Cloudflare AI request failed";
    if (/429|rate.?limit|quota|neurons/i.test(message)) throw new AiRateLimitedError();
    throw new Error(`Cloudflare Workers AI request failed: ${message.slice(0, 240)}`);
  }
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}
function stripCodeFence(value: string) { return value.replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "").trim(); }
function cleanText(value: unknown) { return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : ""; }
function formatTimestamp(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const remainder = whole % 60;
  return hours > 0 ? `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${remainder.toString().padStart(2, "0")}` : `${minutes.toString().padStart(2, "0")}:${remainder.toString().padStart(2, "0")}`;
}

const extractionSchema: Record<string, unknown> = {
  type: "object", additionalProperties: false,
  properties: {
    tasks: { type: "array", items: { type: "object", additionalProperties: false, properties: {
      title: { type: "string" }, assignee: { type: "string" }, assigneeEmail: { type: ["string", "null"] }, deadline: { type: ["string", "null"] }, confidence: { type: "number", minimum: 0, maximum: 1 }, evidence: { type: "string" },
    }, required: ["title", "assignee", "assigneeEmail", "deadline", "confidence", "evidence"] } },
    decisions: { type: "array", items: { type: "object", additionalProperties: false, properties: {
      title: { type: "string" }, owner: { type: "string" }, confidence: { type: "number", minimum: 0, maximum: 1 }, evidence: { type: "string" },
    }, required: ["title", "owner", "confidence", "evidence"] } },
  }, required: ["tasks", "decisions"],
};

const recordingInsightsSchema: Record<string, unknown> = {
  type: "object", additionalProperties: false,
  properties: {
    tasks: { type: "array", items: { type: "object", additionalProperties: false, properties: {
      title: { type: "string" }, assignee: { type: "string" }, deadline: { type: ["string", "null"] }, evidenceTimestamp: { type: ["string", "null"] },
    }, required: ["title", "assignee", "deadline", "evidenceTimestamp"] } },
    decisions: { type: "array", items: { type: "object", additionalProperties: false, properties: {
      title: { type: "string" }, owner: { type: "string" }, evidenceTimestamp: { type: ["string", "null"] },
    }, required: ["title", "owner", "evidenceTimestamp"] } },
  }, required: ["tasks", "decisions"],
};

export class AiNotConfiguredError extends Error {
  status = 503;
  constructor(message = "Cloudflare Workers AI is not configured. Enable the AI binding in the Cloudflare Worker settings and wrangler.jsonc.") { super(message); }
}

export class AiRateLimitedError extends Error {
  status = 429;
  code = "AI_RATE_LIMITED";
  constructor() { super("Cloudflare Workers AI is busy or its usage allowance has been reached. Please retry in a few moments."); }
}
