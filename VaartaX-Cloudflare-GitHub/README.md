# VaartaX on Cloudflare Workers

VaartaX is a full-stack AI meeting-accountability application. This repository is configured for Cloudflare Workers with:

- D1 binding `DB` for accounts, meetings, transcripts, tasks, decisions, chat, and whiteboards
- R2 binding `BUCKET` for private meeting recordings
- Gemini for AI extraction, meeting memory, and live translation
- Resend for email login codes, task emails, and scheduled-meeting reminders

No API key is stored in this repository.

## GitHub → Cloudflare automatic deployment

1. Upload all files in this folder to the root of your GitHub repository.
2. In Cloudflare, open **Workers & Pages → Create application → Import a repository**.
3. Choose the GitHub repository.
4. Keep the Worker name as `vaartax` because it must match `wrangler.jsonc`.
5. Use:
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
   - Root directory: `/`
6. Select **Save and Deploy**.

Wrangler automatically provisions the D1 and R2 bindings declared without IDs in `wrangler.jsonc`. VaartaX creates the initial tables safely on its first request. Later GitHub pushes automatically create new Cloudflare deployments.

## Production secrets

After the Worker exists, open **Workers & Pages → vaartax → Settings → Variables and Secrets → Add**.

Add these values:

| Variable | Type | Required | Purpose |
|---|---|---:|---|
| `GEMINI_API_KEY` | Secret | Yes for AI | Transcription, tasks, decisions, AI memory, live translation |
| `RESEND_API_KEY` | Secret | Yes for accounts/email | Login codes, task emails, scheduled reminders |
| `EMAIL_FROM` | Text or Secret | Yes for email | Verified sender, e.g. `VaartaX <meetings@yourdomain.com>` |
| `GEMINI_MODEL` | Text | No | Already defaults to `gemini-2.5-flash` in `wrangler.jsonc` |

Never add real keys to `.env.example`, source files, GitHub, screenshots, or chat messages.

## Local development (optional)

```bash
npm ci
npm run dev
```

Copy `.env.example` to `.dev.vars` only on your own computer and place local secrets there. `.dev.vars` is ignored by Git through the `.env*` rule.

## Database migrations

The current schema is initialized automatically. When a future code update adds a generated migration, apply it to production with:

```bash
npm run db:migrate:remote
```

## Important production note

The included direct WebRTC meeting connection is appropriate for an MVP. Reliable large group calls require an SFU/TURN service, monitoring, consent controls, retention/deletion controls, and a security review before enterprise launch.
