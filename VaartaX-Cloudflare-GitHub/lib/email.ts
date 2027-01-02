import { getRuntimeEnv } from "@/lib/runtime-env";

export type EmailResult = "sent" | "not_configured" | "failed";

export async function sendAuthCode(input: {
  to: string;
  code: string;
  mode: "login" | "signup";
}): Promise<EmailResult> {
  const runtime = getRuntimeEnv();
  const apiKey = runtime.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
  const from = runtime.EMAIL_FROM ?? process.env.EMAIL_FROM;
  if (!apiKey || !from) return "not_configured";

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: `${input.code} is your VaartaX verification code`,
      text: [
        input.mode === "signup" ? "Create your VaartaX account" : "Log in to VaartaX",
        "",
        `Your verification code is: ${input.code}`,
        "",
        "This code expires in 10 minutes. If you did not request it, ignore this email.",
      ].join("\n"),
    }),
  });

  return response.ok ? "sent" : "failed";
}

export async function sendTaskEmail(input: {
  to: string;
  assignee: string;
  task: string;
  deadline?: string | null;
  meetingTitle: string;
  createdBy: string;
}): Promise<EmailResult> {
  const runtime = getRuntimeEnv();
  const apiKey = runtime.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
  const from = runtime.EMAIL_FROM ?? process.env.EMAIL_FROM;
  if (!apiKey || !from) return "not_configured";

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: `Action item from ${input.meetingTitle}`,
      text: [
        `Hi ${input.assignee},`,
        "",
        `${input.createdBy} assigned you this action item in VaartaX:`,
        input.task,
        input.deadline ? `Due: ${input.deadline}` : "No deadline was set.",
        "",
        `Meeting: ${input.meetingTitle}`,
      ].join("\n"),
    }),
  });

  return response.ok ? "sent" : "failed";
}

export async function scheduleMeetingReminder(input: {
  to: string;
  meetingTitle: string;
  meetingTime: string;
  inviteUrl: string;
}): Promise<EmailResult> {
  const runtime = getRuntimeEnv();
  const apiKey = runtime.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
  const from = runtime.EMAIL_FROM ?? process.env.EMAIL_FROM;
  if (!apiKey || !from) return "not_configured";
  const meetingDate = new Date(input.meetingTime);
  const reminderAt = new Date(meetingDate.getTime() - 30 * 60_000);
  if (Number.isNaN(reminderAt.getTime()) || reminderAt.getTime() <= Date.now()) return "failed";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [input.to], subject: `Reminder: ${input.meetingTitle} starts in 30 minutes`, scheduled_at: reminderAt.toISOString(), text: [`Your VaartaX meeting \"${input.meetingTitle}\" starts in 30 minutes.`, `Scheduled time: ${meetingDate.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`, "", `Join securely: ${input.inviteUrl}`].join("\n") }),
  });
  return response.ok ? "sent" : "failed";
}

export async function sendPassportActivationInvite(input: { to: string; personName: string; organizationName: string; organizationUsername: string; activationUrl: string }): Promise<EmailResult> {
  const runtime = getRuntimeEnv();
  const apiKey = runtime.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
  const from = runtime.EMAIL_FROM ?? process.env.EMAIL_FROM;
  if (!apiKey || !from) return "not_configured";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from, to: [input.to],
      subject: `Your VaartaX membership at ${input.organizationName} is approved`,
      text: [
        `Hi ${input.personName},`,
        "",
        `${input.organizationName} has approved your Passport request.`,
        `Your organisation ID is: ${input.organizationUsername}`,
        "",
        "Activate your organisation membership using this secure link:",
        input.activationUrl,
        "",
        "The link expires in 48 hours and must be opened while signed in to the VaartaX account that submitted the request.",
        "Your permanent Passport ID is separate from this organisation-specific ID.",
      ].join("\n"),
    }),
  });
  return response.ok ? "sent" : "failed";
}
