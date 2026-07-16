"use client";

import { FormEvent, useState } from "react";
import { ArrowRight, KeyRound, LoaderCircle, Mail, ShieldCheck, UserRound } from "lucide-react";

type Mode = "login" | "signup";

export default function AuthForm({ initialMode }: { initialMode: Mode }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [step, setStep] = useState<"details" | "code">("details");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const switchMode = (next: Mode) => {
    setMode(next);
    setStep("details");
    setCode("");
    setError("");
    window.history.replaceState(null, "", `/auth?mode=${next}`);
  };

  const requestCode = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/request-code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, displayName, mode }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not send the code");
      setStep("code");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the code");
    } finally {
      setLoading(false);
    }
  };

  const verify = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, code, mode }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Verification failed");
      window.location.assign("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Verification failed");
      setLoading(false);
    }
  };

  return (
    <section className="auth-card">
      <span className="hero-kicker"><ShieldCheck size={14} /> Secure email verification</span>
      <h1>{mode === "signup" ? "Create your account" : "Welcome back"}</h1>
      <p>{step === "details" ? (mode === "signup" ? "Start your private VaartaX workspace." : "Log in using your verified email.") : `We sent a 6-digit code to ${email}.`}</p>

      <div className="auth-tabs" aria-label="Account mode">
        <button className={mode === "login" ? "active" : ""} onClick={() => switchMode("login")}>Existing user</button>
        <button className={mode === "signup" ? "active" : ""} onClick={() => switchMode("signup")}>New account</button>
      </div>

      {step === "details" ? (
        <form className="auth-form" onSubmit={requestCode}>
          {mode === "signup" ? <label><span><UserRound size={16} /> Your name</span><input value={displayName} onChange={(event) => setDisplayName(event.target.value)} autoComplete="name" maxLength={80} required placeholder="Abhinav Gupta" /></label> : null}
          <label><span><Mail size={16} /> Email address</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required placeholder="you@company.com" /></label>
          {error ? <p className="form-error">{error}</p> : null}
          <button className="btn btn-primary full" disabled={loading}>{loading ? <><LoaderCircle className="spin" size={17} /> Sending…</> : <>Send verification code <ArrowRight size={17} /></>}</button>
        </form>
      ) : (
        <form className="auth-form" onSubmit={verify}>
          <label><span><KeyRound size={16} /> Verification code</span><input className="code-input" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} autoComplete="one-time-code" required placeholder="000000" autoFocus /></label>
          {error ? <p className="form-error">{error}</p> : null}
          <button className="btn btn-primary full" disabled={loading || code.length !== 6}>{loading ? <><LoaderCircle className="spin" size={17} /> Verifying…</> : <>Continue to VaartaX <ArrowRight size={17} /></>}</button>
          <button type="button" className="btn btn-quiet full" onClick={() => { setStep("details"); setCode(""); setError(""); }}>Use a different email</button>
        </form>
      )}
      <small className="auth-privacy">Passwords are not stored. Codes expire after 10 minutes and can be used only once.</small>
    </section>
  );
}
