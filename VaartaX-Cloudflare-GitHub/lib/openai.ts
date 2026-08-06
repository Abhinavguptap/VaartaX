import { getRuntimeEnv } from "@/lib/runtime-env";

export async function askMeetingAI(input: {
  question: string;
  title: string;
  transcript: Array<{ speakerName: string; content: string }>;
  tasks: Array<{ title: string; assignee: string; deadline: string | null; status: string }>;
  decisions: Array<{ title: string; decisionOwner: string }>;
}){
  const runtime = getRuntimeEnv();
  const apiKey = runtime.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY;
  const model = runtime.GEMINI_MODEL ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
  if (!apiKey) throw new AiNotConfiguredError();

  const context = JSON.stringify({
    meeting: input.title,
    transcript: input.transcript.slice(-160),
    tasks: input.tasks,
    decisions: input.decisions,
  });
  const response = await geminiRequest({
    apiKey,
    model,
    systemInstruction: "You are VaartaX, a precise meeting copilot. Answer only from the supplied meeting record. If the record does not contain the answer, say so. Keep the response concise and identify relevant speakers, decisions, and action owners.",
    prompt: `Meeting record:\n${context}\n\nQuestion: ${input.question}`,
    maxOutputTokens: 500,
  });

  const outputText = getGeminiText(response);
  if (!outputText) throw new Error("The Gemini response did not contain text");
  return outputText;
}
export async function translateTranscriptToEnglish(
  content: string,
): Promise<string> {
  const cleanedContent = content.trim();

  if (!cleanedContent) {
    return "";
  }

  const runtime = getRuntimeEnv();
  const apiKey =
    runtime.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY;

  const model =
    runtime.GEMINI_MODEL ??
    process.env.GEMINI_MODEL ??
    "gemini-2.5-flash";

  // Keep the original transcript if Gemini is not configured.
  if (!apiKey) {
    return cleanedContent;
  }

  try {
    const response = await geminiRequest({
      apiKey,
      model,
      systemInstruction: [
        "You are VaartaX's live transcript normalizer.",
        "Return only clear and faithful English transcript text.",
        "If the input is already English, correct only obvious speech-recognition, punctuation, and grammar errors without changing its meaning.",
        "If the input is another language, translate it into natural English.",
        "Preserve names, numbers, dates, commitments, decisions, product names, and technical terms.",
        "Do not summarize the speech.",
        "Do not add any information that was not spoken.",
        "Return only the corrected English transcript without headings, notes, quotation marks, or explanations.",
      ].join(" "),
      prompt: cleanedContent,
      maxOutputTokens: 500,
    });

    return getGeminiText(response) || cleanedContent;
  } catch (error) {
    console.error("Transcript translation failed, keeping original text:", error);

    // Never lose what was actually said. If Gemini is rate-limited, over
    // quota, or briefly unavailable, fall back to the raw recognized text
    // rather than dropping the segment from the meeting record.
    return cleanedContent;
  }
}


export type ExtractedMeetingUpdates = {
  tasks: Array<{
    title: string;
    assignee: string;
    assigneeEmail: string | null;
    deadline: string | null;
    confidence: number;
    evidence: string;
  }>;
  decisions: Array<{
    title: string;
    owner: string;
    confidence: number;
    evidence: string;
  }>;
};

export type ProcessedRecording = {
  transcript: Array<{ speaker: string; timestamp: string | null; content: string }>;
  tasks: Array<{ title: string; assignee: string; deadline: string | null; evidenceTimestamp: string | null }>;
  decisions: Array<{ title: string; owner: string; evidenceTimestamp: string | null }>;
};

export async function processRecordingFile(input: {
  file: File;
  title: string;
  platform: string;
}): Promise<ProcessedRecording> {
  const runtime = getRuntimeEnv();
  const apiKey = runtime.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY;
  const model = runtime.GEMINI_MODEL ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
  if (!apiKey) throw new AiNotConfiguredError();

  const start = await fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-upload-protocol": "resumable",
      "x-goog-upload-command": "start",
      "x-goog-upload-header-content-length": String(input.file.size),
      "x-goog-upload-header-content-type": input.file.type || "application/octet-stream",
    },
    body: JSON.stringify({ file: { display_name: input.file.name } }),
  });
  if (!start.ok) throw new Error(`Gemini file upload could not start (${start.status})`);
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!uploadUrl) throw new Error("Gemini did not return a recording upload URL");

  const uploaded = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "content-length": String(input.file.size),
      "x-goog-upload-offset": "0",
      "x-goog-upload-command": "upload, finalize",
    },
    body: input.file.stream(),
  });
  if (!uploaded.ok) throw new Error(`Gemini recording upload failed (${uploaded.status})`);
  let fileInfo = (await uploaded.json()) as { file?: { name?: string; uri?: string; state?: string } };
  const fileName = fileInfo.file?.name;
  for (let attempt = 0; fileName && fileInfo.file?.state === "PROCESSING" && attempt < 18; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const status = await fetch(`https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(apiKey)}`);
    if (!status.ok) break;
    fileInfo = await status.json() as typeof fileInfo;
  }
  if (!fileInfo.file?.uri || fileInfo.file.state === "FAILED") throw new Error("Gemini could not prepare this recording for analysis");

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: "You are VaartaX's recording processor. Transcribe faithfully with speaker labels and timestamps when discernible. Extract only explicit action commitments and confirmed decisions. Never invent names, deadlines, tasks, or decisions." }] },
      contents: [{ role: "user", parts: [
        { fileData: { mimeType: input.file.type || "application/octet-stream", fileUri: fileInfo.file.uri } },
        { text: `Process this ${input.platform} meeting recording titled ${JSON.stringify(input.title)}. Return the complete useful transcript plus explicit tasks and confirmed decisions.` },
      ] }],
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: recordingSchema, maxOutputTokens: 8192 },
    }),
  });
  if (!response.ok) throw new Error(`Gemini recording analysis failed (${response.status})`);
  const text = getGeminiText(await response.json());
  if (!text) throw new Error("Gemini did not return recording results");
  const parsed = JSON.parse(text) as ProcessedRecording;
  return {
    transcript: Array.isArray(parsed.transcript) ? parsed.transcript : [],
    tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
  };
}

export async function extractMeetingUpdates(input: {
  title: string;
  transcript: Array<{ speakerName: string; content: string }>;
  participants: Array<{ displayName: string; email: string | null }>;
  existingTasks: Array<{ title: string; assignee: string }>;
  existingDecisions: Array<{ title: string; decisionOwner: string }>;
}): Promise<ExtractedMeetingUpdates> {
  const runtime = getRuntimeEnv();
  const apiKey = runtime.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY;
  const model = runtime.GEMINI_MODEL ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
  if (!apiKey) throw new AiNotConfiguredError();

  const record = JSON.stringify({
    meeting: input.title,
    participants: input.participants,
    existingTasks: input.existingTasks,
    existingDecisions: input.existingDecisions,
    transcript: input.transcript.slice(-220),
  });
  const data = await geminiRequest({
    apiKey,
    model,
    systemInstruction: [
      "You are VaartaX's real-time accountability extractor, acting like an experienced chief of staff taking notes in a live meeting.",
      "Your job is to understand INTENT, not to spot keywords. Never require the literal word 'task', 'action item', or 'decision' to appear — most real commitments are phrased casually.",
      "Recognize a task from natural patterns such as: a first-person commitment ('I'll send the deck by Friday'), a direct assignment ('can you own the migration', 'Priya, please follow up with the vendor'), a request accepted by the assignee ('sure, I'll handle that'), or a clear next step someone agrees to own, even if phrased as a question, a to-do, a promise, or a plan.",
      "Reason across adjacent transcript turns: connect an assignment with a later acceptance, resolve 'I', 'you', 'he', or 'she' from the named speakers and addressee only when unambiguous, and combine scattered details into one concise action instead of copying a sentence.",
      "Recognize a decision from natural patterns such as: the group settling on an option ('let's go with option B', 'we'll ship on the 12th then'), a clear agreement after discussion, or someone with authority confirming a choice — even without the word 'decide' or 'decision'.",
      "Do NOT extract vague intentions, brainstorming, hypotheticals, questions still under debate, or statements about the past. 'Maybe we could look into X' or 'I think we should consider Y' is not yet a task unless someone actually commits to owning it.",
      "A task requires a concrete action and a specific, named assignee (a real participant, not 'someone' or 'the team'). A decision requires clear agreement or confirmation from the conversation, not just a suggestion.",
      "Never invent an assignee, email, deadline, task, or decision that was not actually implied by the conversation. Do not repeat existing items or near-duplicates of them.",
      "Use participant directory emails only when the assignee name clearly matches. Never use an email merely spoken in the transcript. Set uncertain optional fields to null.",
      "Write each task title as a clear, self-contained action in your own words (e.g. 'Send the revised deck to the client' rather than a verbatim quote), so it reads correctly outside the conversation.",
      "Prefer a specific deliverable and intended result. Remove filler, greetings, hedging, and conversational wording while preserving the exact meaning. Never turn a general discussion topic into a task.",
      "Confidence must reflect how explicit and unambiguous the commitment or agreement is, not how many keywords were used.",
    ].join(" "),
    prompt: `Analyze this current meeting record:\n${record}`,
    maxOutputTokens: 1200,
    responseJsonSchema: extractionSchema,
  });

  const outputText = getGeminiText(data);
  if (!outputText) throw new Error("The Gemini extraction response did not contain structured text");
  const parsed = JSON.parse(outputText) as ExtractedMeetingUpdates;
  return {
    tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
  };
}

async function geminiRequest(input: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  prompt: string;
  maxOutputTokens: number;
  responseJsonSchema?: Record<string, unknown>;
}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent?key=${encodeURIComponent(input.apiKey)}`;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: input.systemInstruction }] },
    contents: [{ role: "user", parts: [{ text: input.prompt }] }],
    generationConfig: {
      maxOutputTokens: input.maxOutputTokens,
      ...(input.responseJsonSchema
        ? { responseMimeType: "application/json", responseJsonSchema: input.responseJsonSchema }
        : {}),
    },
  });

  const maxAttempts = 3;
  let lastError: Error = new Error("Gemini request failed");
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body });
    if (response.ok) return response.json();

    // 429 (quota/rate limit) will not recover within a few hundred
    // milliseconds — retrying it immediately just burns more wall time
    // and another attempt against the same exhausted quota. Fail fast
    // with a typed error instead so callers can back off appropriately.
    if (response.status === 429) throw new AiRateLimitedError();

    const detail = await response.text();
    const friendly = friendlyGeminiError(response.status, detail);
    lastError = new Error(friendly);

    // Only retry genuinely transient server-side errors (overload/5xx).
    const transient = response.status === 503 || response.status >= 500;
    if (!transient || attempt === maxAttempts) throw lastError;
    await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
  }
  throw lastError;
}

function friendlyGeminiError(status: number, detail: string) {
  let message = "";
  try {
    const parsed = JSON.parse(detail) as { error?: { message?: string } };
    message = parsed.error?.message ?? "";
  } catch {
    message = detail.slice(0, 180);
  }
  if (status === 429) return "Gemini's request rate limit or quota was reached. This will recover automatically — check your plan and billing details if it persists.";
  if (status === 503) return "Gemini is temporarily overloaded. Retrying automatically.";
  return `Gemini request failed (${status})${message ? `: ${message}` : ""}`;
}

function getGeminiText(data: unknown) {
  const value = data as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return value.candidates?.flatMap((candidate) => candidate.content?.parts ?? []).map((part) => part.text ?? "").join("").trim();
}

const extractionSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    tasks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" }, assignee: { type: "string" },
          assigneeEmail: { type: ["string", "null"] }, deadline: { type: ["string", "null"] },
          confidence: { type: "number", minimum: 0, maximum: 1 }, evidence: { type: "string" },
        },
        required: ["title", "assignee", "assigneeEmail", "deadline", "confidence", "evidence"],
      },
    },
    decisions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" }, owner: { type: "string" },
          confidence: { type: "number", minimum: 0, maximum: 1 }, evidence: { type: "string" },
        },
        required: ["title", "owner", "confidence", "evidence"],
      },
    },
  },
  required: ["tasks", "decisions"],
};

const recordingSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    transcript: { type: "array", items: { type: "object", additionalProperties: false, properties: {
      speaker: { type: "string" }, timestamp: { type: ["string", "null"] }, content: { type: "string" },
    }, required: ["speaker", "timestamp", "content"] } },
    tasks: { type: "array", items: { type: "object", additionalProperties: false, properties: {
      title: { type: "string" }, assignee: { type: "string" }, deadline: { type: ["string", "null"] }, evidenceTimestamp: { type: ["string", "null"] },
    }, required: ["title", "assignee", "deadline", "evidenceTimestamp"] } },
    decisions: { type: "array", items: { type: "object", additionalProperties: false, properties: {
      title: { type: "string" }, owner: { type: "string" }, evidenceTimestamp: { type: ["string", "null"] },
    }, required: ["title", "owner", "evidenceTimestamp"] } },
  },
  required: ["transcript", "tasks", "decisions"],
};

export class AiNotConfiguredError extends Error {
  status = 503;

  constructor() {
    super("The meeting chatbot is ready for a Gemini API key");
  }
}

export class AiRateLimitedError extends Error {
  status = 429;
  code = "AI_RATE_LIMITED";

  constructor() {
    super("Gemini's request rate limit or quota was reached. This will recover automatically.");
  }
}
