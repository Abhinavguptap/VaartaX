export interface VaartaXRuntimeEnv {
  DB?: D1Database;
  BUCKET?: R2Bucket;
  AI?: Ai;
  // Kept temporarily for the existing live voice translation flow.
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

declare global {
  var __VAARTAX_RUNTIME_ENV__: VaartaXRuntimeEnv | undefined;
}

export function installRuntimeEnv(env: VaartaXRuntimeEnv) {
  globalThis.__VAARTAX_RUNTIME_ENV__ = env;
}

export function getRuntimeEnv(): VaartaXRuntimeEnv {
  return globalThis.__VAARTAX_RUNTIME_ENV__ ?? {};
}
