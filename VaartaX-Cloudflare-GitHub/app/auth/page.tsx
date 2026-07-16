import { redirect } from "next/navigation";
import { getVaartaXUser } from "@/app/auth";
import AuthForm from "./auth-form";
import VaartaXBrand from "@/app/vaartax-brand";

export const dynamic = "force-dynamic";

export default async function AuthPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  if (await getVaartaXUser()) redirect("/");
  const params = await searchParams;
  const mode = params.mode === "signup" ? "signup" : "login";

  return (
    <main className="auth-shell">
      <div className="public-glow glow-a" />
      <div className="public-glow glow-b" />
      <a href="/" className="auth-brand" aria-label="Back to VaartaX"><VaartaXBrand priority /></a>
      <AuthForm initialMode={mode} />
    </main>
  );
}
