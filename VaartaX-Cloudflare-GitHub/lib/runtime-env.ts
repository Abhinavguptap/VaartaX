export interface VaartaXRuntimeEnv {
  DB?: D1Database;
  BUCKET?: R2Bucket;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  LOCAL_AI_BASE_URL?: string;
  LOCAL_AI_TOKEN?: string;
  OLLAMA_MODEL?: string;
  WHISPER_MODEL?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

declare global {
  // The Worker entry point installs the request bindings before handing the
  // request to the app router. Keeping this bridge local avoids importing the
  // Cloudflare-only module protocol during Node-based build verification.
  var __VAARTAX_RUNTIME_ENV__: VaartaXRuntimeEnv | undefined;
}

export function installRuntimeEnv(env: VaartaXRuntimeEnv) {
  globalThis.__VAARTAX_RUNTIME_ENV__ = env;
}

export function getRuntimeEnv(): VaartaXRuntimeEnv {
  return globalThis.__VAARTAX_RUNTIME_ENV__ ?? {};
}
