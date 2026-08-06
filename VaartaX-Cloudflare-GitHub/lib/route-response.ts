import { UnauthorizedError } from "./actor";
import { AiNotConfiguredError, AiRateLimitedError } from "./openai";

export function routeError(error: unknown) {
  if (error instanceof UnauthorizedError) {
    return Response.json({ error: error.message }, { status: error.status });
  }

  if (error instanceof AiNotConfiguredError) {
    return Response.json({ error: error.message, code: "AI_NOT_CONFIGURED" }, { status: error.status });
  }

  if (error instanceof AiRateLimitedError) {
    return Response.json({ error: error.message, code: error.code }, { status: error.status });
  }

  const message = error instanceof Error ? error.message : "Unexpected error";
  const missingStorage = message.includes("binding `DB`") || message.includes("no such table");
  return Response.json(
    { error: missingStorage ? "Workspace storage is being prepared. Please try again shortly." : message },
    { status: missingStorage ? 503 : 500 },
  );
}
