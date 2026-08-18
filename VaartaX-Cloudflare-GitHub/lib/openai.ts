import { getRuntimeEnv } from "@/lib/runtime-env";

type LocalAiConfig = {
  baseUrl: string;
  token: string;
  ollamaModel: string;
  whisperModel: string;
};

export async function askMeetingAI(input: {
  question: string;
  title: string;
  transcript: Array<{ speakerName: string; content: string }>;
  tasks: Array<{ title: string; assignee: string; deadline: string | null; status: string }>;
  decisions: Array<{ title: string; decisionOwner: string }>;
}) {
  const context = JSON.stringify({ meeting: input.title, transcript: input.transcript.slice(-160), tasks: input.tasks, decisions: input.decisions });
  return localAiText({
    systemInstruction: "You are VaartaX, a precise meeting copilot. Answer only from the supplied meeting record. If the record does not contain the answer, say so. Keep the response concise and identify relevant speakers, decisions, and action owners.",
    prompt: `Meeting record:\n${context}\n\nQuestion: ${input.question}`,
    maxOutputTokens: 500,
  });
}

export async function translateTranscriptToEnglish(content: string): Promise<string> {
  const cleanedContent = content.trim();
  if (!cleanedContent) return "";
  try {
    return await localAiText({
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
      maxOutputTokens: 160,
      contextTokens: 1024,
    });
  } catch (error) {
    console.error("Transcript normalization failed:", error);
    throw new Error("English transcription is temporarily unavailable; VaartaX will retry this speech line");
  }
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

type WhisperResponse = { text?: string; segments?: Array<{ start?: number; end?: number; text?: string }> };

export async function processRecordingFile(input: { file: File; title: string; platform: string }): Promise<ProcessedRecording> {
  const config = localAiConfig();
  const form = new FormData();
  form.append("file", input.file, input.file.name);
  form.append("model", config.whisperModel);
  form.append("language", "auto");
  form.append("response_format", "verbose_json");
  const response = await fetch(`${config.baseUrl}/v1/audio/transcriptions`, {
    method: "POST",
    headers: authorizationHeaders(config),
    body: form,
  });
  if (!response.ok) throw await localAiHttpError(response, "Whisper transcription");
  const whisper = (await response.json()) as WhisperResponse;
  const transcript = (whisper.segments ?? []).map((segment) => ({
    speaker: "Speaker",
    timestamp: typeof segment.start === "number" ? formatTimestamp(segment.start) : null,
    content: cleanText(segment.text),
  })).filter((segment) => segment.content);
  if (!transcript.length && cleanText(whisper.text)) transcript.push({ speaker: "Speaker", timestamp: null, content: cleanText(whisper.text) });
  if (!transcript.length) return { transcript: [], tasks: [], decisions: [] };
  const record = transcript.map((segment) => `${segment.timestamp ? `[${segment.timestamp}] ` : ""}${segment.speaker}: ${segment.content}`).join("\n").slice(0, 80_000);
  const insights = await localAiJson<Pick<ProcessedRecording, "tasks" | "decisions">>({
    systemInstruction: "You are VaartaX's recording analyst. Extract only explicit action commitments and confirmed decisions from the supplied Whisper transcript. Never invent names, owners, deadlines, tasks, decisions, or timestamps. Use an evidence timestamp only when it appears in the transcript. Return empty arrays when nothing qualifies.",
    prompt: `Meeting title: ${JSON.stringify(input.title)}\nPlatform: ${JSON.stringify(input.platform)}\nTranscript:\n${record}`,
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
  // A small rolling window is both faster on local CPUs and less likely to
  // rediscover an old commitment. Existing outcomes are still included for
  // semantic duplicate checks.
  const record = JSON.stringify({ meeting: input.title, participants: input.participants, existingTasks: input.existingTasks.slice(-100), existingDecisions: input.existingDecisions.slice(-100), transcript: input.transcript.slice(-48) });
  const parsed = await localAiJson<ExtractedMeetingUpdates>({
    systemInstruction: [
      "You are VaartaX's real-time accountability extractor, acting like an experienced chief of staff.",
      "Understand intent rather than spotting keywords.",
      "Recognize natural commitments, direct assignments, accepted requests, agreed next steps, and clearly confirmed choices.",
      "Reason across adjacent turns and resolve pronouns only when unambiguous.",
      "Do not extract brainstorming, hypotheticals, unresolved questions, vague intentions, or past actions.",
      "A task requires a concrete action and a specific named participant as assignee.",
      "A decision requires clear agreement or authoritative confirmation.",
      "Never invent an assignee, email, deadline, task, decision, or evidence.",
      "Do not repeat an existing or near-duplicate item.",
      "Use participant emails only when the assignee name clearly matches.",
      "Write concise self-contained action and decision titles.",
      "Evidence must be a short faithful excerpt from the supplied transcript.",
      "Confidence must reflect how explicit and unambiguous the commitment is.",
    ].join(" "),
    prompt: `Analyze this current meeting record:\n${record}`,
    maxOutputTokens: 450,
    contextTokens: 2048,
    schema: extractionSchema,
  });
  return { tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [], decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [] };
}

function localAiConfig(): LocalAiConfig {
  const runtime = getRuntimeEnv();
  const baseUrl = (runtime.LOCAL_AI_BASE_URL ?? process.env.LOCAL_AI_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const token = (runtime.LOCAL_AI_TOKEN ?? process.env.LOCAL_AI_TOKEN ?? "").trim();
  if (!baseUrl || !token) throw new AiNotConfiguredError();
  return {
    baseUrl,
    token,
    ollamaModel: (runtime.OLLAMA_MODEL ?? process.env.OLLAMA_MODEL ?? "qwen2.5:3b").trim(),
    whisperModel: (runtime.WHISPER_MODEL ?? process.env.WHISPER_MODEL ?? "small").trim(),
  };
}

async function localAiText(input: { systemInstruction: string; prompt: string; maxOutputTokens: number; contextTokens?: number }): Promise<string> {
  return localAiChat(input);
}

async function localAiJson<T>(input: { systemInstruction: string; prompt: string; maxOutputTokens: number; contextTokens?: number; schema: Record<string, unknown> }): Promise<T> {
  const text = await localAiChat(input);
  try { return JSON.parse(stripCodeFence(text)) as T; }
  catch { throw new Error("Local AI returned invalid structured data"); }
}

async function localAiChat(input: { systemInstruction: string; prompt: string; maxOutputTokens: number; contextTokens?: number; schema?: Record<string, unknown> }): Promise<string> {
  const config = localAiConfig();
  const response = await fetch(`${config.baseUrl}/api/chat`, {
    method: "POST",
    headers: { ...authorizationHeaders(config), "content-type": "application/json" },
    body: JSON.stringify({
      model: config.ollamaModel,
      stream: false,
      messages: [{ role: "system", content: input.systemInstruction }, { role: "user", content: input.prompt }],
      ...(input.schema ? { format: input.schema } : {}),
      keep_alive: "30m",
      options: { temperature: 0, num_predict: input.maxOutputTokens, num_ctx: input.contextTokens ?? 3072 },
    }),
  });
  if (!response.ok) throw await localAiHttpError(response, "Ollama request");
  const result = (await response.json()) as { message?: { content?: string }; error?: string };
  const text = result.message?.content?.trim();
  if (!text) throw new Error(result.error || "Ollama returned an empty response");
  return text;
}

function authorizationHeaders(config: LocalAiConfig) { return { authorization: `Bearer ${config.token}` }; }

async function localAiHttpError(response: Response, operation: string) {
  const detail = (await response.text()).slice(0, 300);
  if (response.status === 401 || response.status === 403) return new AiNotConfiguredError("The local AI gateway token is invalid");
  if (response.status === 429) return new AiRateLimitedError();
  return new Error(`${operation} failed (${response.status})${detail ? `: ${detail}` : ""}`);
}

function stripCodeFence(value: string) { return value.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim(); }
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
  constructor(message = "Configure LOCAL_AI_BASE_URL and LOCAL_AI_TOKEN to enable VaartaX AI") { super(message); }
}

export class AiRateLimitedError extends Error {
  status = 429;
  code = "AI_RATE_LIMITED";
  constructor() { super("The local AI gateway is busy. VaartaX will retry automatically."); }
}
