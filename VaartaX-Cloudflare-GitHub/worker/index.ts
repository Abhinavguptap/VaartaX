/** Cloudflare Worker entry point for VaartaX. */
import handler from "vinext/server/app-router-entry";
import { installRuntimeEnv } from "../lib/runtime-env";
import { ensureDatabaseSchema } from "../db/bootstrap";

interface Env {
  ASSETS: Fetcher;
  DB?: D1Database;
  BUCKET: R2Bucket;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  LOCAL_AI_BASE_URL?: string;
  LOCAL_AI_TOKEN?: string;
  OLLAMA_MODEL?: string;
  WHISPER_MODEL?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    installRuntimeEnv(env);
    const url = new URL(request.url);
    if (env.DB) await ensureDatabaseSchema(env.DB);
    return secureResponse(await handler.fetch(request, env, ctx), url.pathname.startsWith("/api/"));
  },
};

function secureResponse(response: Response, privateApi: boolean) {
  const secured = new Response(response.body, response);
  secured.headers.set("X-Content-Type-Options", "nosniff");
  secured.headers.set("X-Frame-Options", "DENY");
  secured.headers.set("Referrer-Policy", "no-referrer");
  secured.headers.set("Permissions-Policy", "geolocation=(), payment=(), usb=(), camera=(self), microphone=(self)");
  secured.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if (privateApi) secured.headers.set("Cache-Control", "private, no-store, max-age=0");
  return secured;
}

export default worker;
