import { UnauthorizedError } from "./actor";
import { AiNotConfiguredError, AiRateLimitedError } from "./openai";

/**
 * Never return raw exception messages from API routes. Database drivers,
 * providers and parsers can include SQL, object keys, request data or secrets.
 * Keep diagnostics in server logs and expose only stable public errors.
 */
export function routeError(error: unknown) {
  if (error instanceof UnauthorizedError) {
    return Response.json({ error: error.message }, { status: error.status });
  }

  if (error instanceof AiNotConfiguredError) {
    return Response.json({ error: "AI services are temporarily unavailable.", code: "AI_NOT_CONFIGURED" }, { status: error.status });
  }

  if (error instanceof AiRateLimitedError) {
    return Response.json({ error: "AI capacity is temporarily limited. Please retry shortly.", code: error.code }, { status: error.status });
  }

  const message = error instanceof Error ? error.message : "";
  const missingStorage = message.includes("binding `DB`") || message.includes("no such table");
  const incidentId = crypto.randomUUID();
  // Do not log request bodies, credentials, cookies or provider payloads here.
  console.error("VaartaX API failure", { incidentId, errorType: error instanceof Error ? error.name : "UnknownError" });
  return Response.json(
    {
      error: missingStorage
        ? "Workspace storage is being prepared. Please try again shortly."
        : "The request could not be completed. Please try again.",
      incidentId,
    },
    { status: missingStorage ? 503 : 500 },
  );
}
