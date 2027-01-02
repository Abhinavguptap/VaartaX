import { ArrowRight, Bot, CalendarClock, CheckCircle2, LockKeyhole, Radio, ShieldCheck, Sparkles, Video } from "lucide-react";
import VaartaXBrand from "./vaartax-brand";
import { getVaartaXUser } from "@/app/auth";
import VaartaXApp from "@/app/vaartax-app";

export const dynamic = "force-dynamic";

export default async function Home() {
  const signedInUser = await getVaartaXUser();
  const user = signedInUser ?? (process.env.NODE_ENV !== "production" ? {
    email: "preview@vaartax.local",
    displayName: "Local preview",
    fullName: null,
  } : null);

  if (!user) {
    const signInPath = "/auth?mode=login";
    const signUpPath = "/auth?mode=signup";
    return <PublicWelcome signInPath={signInPath} signUpPath={signUpPath} />;
  }

  return (
    <VaartaXApp
      user={{ email: user.email, displayName: user.displayName, accountType: signedInUser?.accountType ?? "individual" }}
      signOutPath={signedInUser ? "/api/auth/logout" : null}
    />
  );
}

function PublicWelcome({ signInPath, signUpPath }: { signInPath: string; signUpPath: string }) {
  return (
    <main className="public-shell">
      <div className="public-glow glow-a" />
      <div className="public-glow glow-b" />
      <header className="public-nav">
        <VaartaXBrand priority />
        <a className="btn btn-quiet" href={signInPath}>Existing user login</a>
      </header>
      <section className="public-hero">
        <div className="public-copy">
          <span className="hero-kicker"><Radio size={14} /> Live meeting accountability</span>
          <h1>Meet. Decide.<br /><em>Move work forward.</em></h1>
          <p>Run secure live meetings where transcripts, action items, decisions, and AI answers stay connected to the conversation.</p>
          <div className="hero-actions">
            <a className="btn btn-primary btn-large" href={signUpPath}>Create new account <ArrowRight size={18} /></a>
            <a className="btn btn-glass btn-large" href={signInPath}>Log in to existing account</a>
          </div>
          <p className="auth-provider-note">New users create a secure account through the identity provider. Existing users log in with the same verified email they used before.</p>
          <div className="trust-row"><span><ShieldCheck size={16} /> Secure workspace data</span><span><LockKeyhole size={16} /> Private account records</span></div>
        </div>
        <div className="hero-console" aria-label="VaartaX meeting workflow preview">
          <div className="console-top"><span className="live-pill"><i /> LIVE</span><span>Private meeting room</span><Video size={18} /></div>
          <div className="console-stage">
            <div className="stage-orb"><Sparkles size={27} /></div>
            <strong>Your meeting becomes a live record</strong>
            <p>Every participant contributes to one transcript, task list, and decision log.</p>
          </div>
          <div className="console-flow">
            <span><Radio size={17} /> Transcript</span><i /><span><CheckCircle2 size={17} /> Tasks</span><i /><span><Bot size={17} /> AI memory</span>
          </div>
          <div className="console-schedule"><CalendarClock size={19} /><div><small>Start now or schedule</small><strong>Share one secure invite link</strong></div><ArrowRight size={17} /></div>
        </div>
      </section>
      <footer className="public-footer">VaartaX · Meeting intelligence with accountable outcomes</footer>
    </main>
  );
}
