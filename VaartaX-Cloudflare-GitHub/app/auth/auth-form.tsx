"use client";

import { FormEvent, useState } from "react";
import { ArrowRight, KeyRound, LoaderCircle, LockKeyhole, Mail, ShieldCheck, UserRound, Copy, Check } from "lucide-react";

type Mode = "login" | "signup";
type Step = "details" | "forgot" | "recovery" | "reset" | "legacy-code" | "success";
type AccountType = "individual" | "organisation";

export default function AuthForm({ initialMode }: { initialMode: Mode }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [step, setStep] = useState<Step>("details");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accountType, setAccountType] = useState<AccountType>("individual");
  const [organizationName, setOrganizationName] = useState("");
  const [organizationCategory, setOrganizationCategory] = useState("employer");
  const [organizationDescription, setOrganizationDescription] = useState("");
  const [organizationWebsite, setOrganizationWebsite] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [newRecoveryCode, setNewRecoveryCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const switchMode = (next: Mode) => {
    setMode(next); setStep("details"); setError(""); setPassword("");
    window.history.replaceState(null, "", `/auth?mode=${next}`);
  };

  async function submit(event: FormEvent, url: string, body: object, onSuccess: (data: { error?: string; recoveryCode?: string }) => void) {
    event.preventDefault(); setLoading(true); setError("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Request failed");
      onSuccess(data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Request failed"); }
    finally { setLoading(false); }
  }

  const register = (event: FormEvent) => submit(event, "/api/auth/register", { email, displayName, password, accountType, organizationName, organizationCategory, organizationDescription, organizationWebsite }, data => {
    setNewRecoveryCode(data.recoveryCode ?? ""); setStep("success");
  });
  const login = (event: FormEvent) => submit(event, "/api/auth/login", { email, password }, () => window.location.assign("/"));
  const verifyRecovery = (event: FormEvent) => submit(event, "/api/auth/recovery/verify", { email, recoveryCode }, () => setStep("reset"));
  const sendLegacyCode = (event: FormEvent) => submit(event, "/api/auth/request-code", { email, mode: "login" }, () => setEmailCodeSent(true));
  const verifyLegacyCode = (event: FormEvent) => submit(event, "/api/auth/verify", { email, code: emailCode, mode: "login" }, () => window.location.assign("/"));
  const resetPassword = (event: FormEvent) => submit(event, "/api/auth/recovery/reset", { password }, data => {
    setNewRecoveryCode(data.recoveryCode); setStep("success");
  });

  const copyCode = async () => {
    await navigator.clipboard.writeText(newRecoveryCode);
    setCopied(true);
  };

  return (
    <section className="auth-card">
      <span className="hero-kicker"><ShieldCheck size={14} /> Secure VaartaX account</span>
      {step === "success" ? <>
        <h1>Save your recovery code</h1>
        <p>This code is shown only once. Store it somewhere private. You will need it if you forget your password.</p>
        <div className="recovery-code-display">{newRecoveryCode}</div>
        <button type="button" className="btn btn-quiet full" onClick={copyCode}>{copied ? <Check size={16}/> : <Copy size={16}/>} {copied ? "Copied" : "Copy recovery code"}</button>
        <button type="button" className="btn btn-primary full" style={{marginTop:10}} onClick={() => window.location.assign("/")}>Continue to VaartaX <ArrowRight size={17}/></button>
        <small className="auth-privacy">Do not share this code. A new code replaces the previous one after a password reset.</small>
      </> : <>
        <h1>{step === "forgot" || step === "recovery" ? "Recover your account" : step === "reset" ? "Choose a new password" : mode === "signup" ? "Create your account" : "Welcome back"}</h1>
        <p>{step === "details" ? (mode === "signup" ? "Choose an individual or organisation account to get the right VaartaX portal." : "Log in to your meeting workspace.") : step === "forgot" || step === "recovery" ? "Enter your registered email and the recovery code you saved." : "Choose a strong password you have not used before."}</p>
        {step === "details" ? <>
          <div className="auth-tabs" aria-label="Account mode">
            <button className={mode === "login" ? "active" : ""} onClick={() => switchMode("login")}>Existing user</button>
            <button className={mode === "signup" ? "active" : ""} onClick={() => switchMode("signup")}>New account</button>
          </div>
          <form className="auth-form" onSubmit={mode === "signup" ? register : login}>
            {mode === "signup" && <>
              <div className="auth-account-type"><span>What type of account are you creating?</span><div>
                <button type="button" className={accountType === "individual" ? "active" : ""} onClick={() => setAccountType("individual")}><UserRound size={16}/> Individual</button>
                <button type="button" className={accountType === "organisation" ? "active" : ""} onClick={() => setAccountType("organisation")}><ShieldCheck size={16}/> Organisation</button>
              </div></div>
              <label><span><UserRound size={16}/> {accountType === "organisation" ? "Administrator name" : "Your name"}</span><input value={displayName} onChange={e=>setDisplayName(e.target.value)} autoComplete="name" maxLength={80} required placeholder="Your name"/></label>
              {accountType === "organisation" && <>
                <label><span><ShieldCheck size={16}/> Organisation name</span><input value={organizationName} onChange={e=>setOrganizationName(e.target.value)} maxLength={160} required placeholder="Registered or commonly used name"/></label>
                <label><span><ShieldCheck size={16}/> Organisation type</span><select value={organizationCategory} onChange={e=>setOrganizationCategory(e.target.value)}><option value="employer">Company / Employer</option><option value="education">Educational institution</option><option value="ngo">NGO / Non-profit</option><option value="professional">Professional association</option></select></label>
                <label><span>What does your organisation do?</span><textarea value={organizationDescription} onChange={e=>setOrganizationDescription(e.target.value)} maxLength={1200} required placeholder="Briefly describe your organisation and its activities"/></label>
                <label><span>Organisation website (optional)</span><input type="url" value={organizationWebsite} onChange={e=>setOrganizationWebsite(e.target.value)} placeholder="https://example.org"/></label>
              </>}
            </>}
            <label><span><Mail size={16}/> Email address</span><input type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" required placeholder="you@company.com"/></label>
            <label><span><LockKeyhole size={16}/> Password</span><input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={12} maxLength={128} required placeholder="At least 12 characters"/></label>
            {error && <p className="form-error">{error}</p>}
            {mode === "signup" && error.toLowerCase().includes("account already exists") ? <div className="auth-existing-account"><span>This email is already registered. Sign in to your existing account instead.</span><button type="button" onClick={() => switchMode("login")}>Go to login</button></div> : null}
            <button className="btn btn-primary full" disabled={loading}>{loading ? <><LoaderCircle className="spin" size={17}/> Please wait…</> : <>{mode === "signup" ? "Create account" : "Log in"} <ArrowRight size={17}/></>}</button>
          </form>
          {mode === "login" && <><button type="button" className="auth-text-button" onClick={()=>{setStep("forgot");setError("");}}>Forgot password?</button><button type="button" className="auth-text-button" onClick={()=>{setStep("legacy-code");setError("");}}>Log in with email verification (existing accounts)</button></>}
        </> : step === "forgot" || step === "recovery" ? <form className="auth-form" onSubmit={verifyRecovery}>
          <label><span><Mail size={16}/> Registered email</span><input type="email" value={email} onChange={e=>setEmail(e.target.value)} required placeholder="you@company.com"/></label>
          <label><span><KeyRound size={16}/> Recovery code</span><input value={recoveryCode} onChange={e=>setRecoveryCode(e.target.value.toUpperCase())} required placeholder="VTX-XXXX-XXXX-XXXX-XXXX"/></label>
          {error && <p className="form-error">{error}</p>}
          <button className="btn btn-primary full" disabled={loading}>{loading ? "Verifying…" : "Verify recovery code"}</button>
          <button type="button" className="btn btn-quiet full" onClick={()=>{setStep("details");setError("");}}>Back to login</button>
        </form> : <form className="auth-form" onSubmit={resetPassword}>
          <label><span><LockKeyhole size={16}/> New password</span><input type="password" value={password} onChange={e=>setPassword(e.target.value)} minLength={12} maxLength={128} autoComplete="new-password" required placeholder="At least 12 characters"/></label>
          {error && <p className="form-error">{error}</p>}
          <button className="btn btn-primary full" disabled={loading}>{loading ? "Updating…" : "Reset password"}</button>
        </form>}
      </>}
      <small className="auth-privacy">Passwords are securely hashed. Recovery codes are stored as hashes and cannot be retrieved.</small>
    </section>
  );
}
