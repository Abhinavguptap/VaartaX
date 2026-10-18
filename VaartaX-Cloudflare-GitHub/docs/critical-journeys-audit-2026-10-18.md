# Critical user-journey audit — 18 October 2026

Audited source: main at `8b9bb2d069b86c910ad5dab9ea97331224702cee`.
Scope: sign-in, meeting join, and transcript-to-task creation.
This PR adds an audit report and a reproducible fixture harness. It changes no application behaviour.

## Executed verification

Command (Node 24+):

```sh
cd VaartaX-Cloudflare-GitHub
node --experimental-vm-modules --test tests/critical-journeys.audit.test.mjs
```

Result: **9 checks passed, 0 failed** in the audit execution environment.
The harness executes the actual TypeScript route modules with in-memory query fixtures and stubbed email/AI responses. It also executes the extracted client automation handlers with a stubbed timer.
Some checks intentionally assert the currently broken behaviour to provide reproducible evidence; green audit checks do **not** mean the defects are fixed.

No external email/model calls were sent. No production data, secrets, deployment, paid API or CI execution was used. No AGENTS.md was present in the inspected repository tree.

## Findings

### P1 — Recognised speech cannot be saved when the local AI gateway is unavailable

Source: `app/api/rooms/[token]/route.ts` transcript action; `lib/openai.ts`; `app/meeting-room.tsx` postTranscriptSegment.

Reproduction in the fixture:
1. Join an active meeting as its admitted host with microphone enabled.
2. Leave LOCAL_AI_BASE_URL/LOCAL_AI_TOKEN unset.
3. Submit a recognised transcript line to the room route.
4. Observe HTTP **500** and **zero transcript rows** saved.

The route translates/normalises text before inserting it. The normaliser catches the configuration error and throws a generic error, so the route returns 500. The client retries a line three times and then only displays a notice; the failed line is not durably queued.

Recommendation: decouple raw transcript persistence from optional normalisation, preserve source text/provenance, and surface a retryable configuration/availability state. Decide the English-only display policy explicitly. This is a recommendation, not implemented here.

### P1 — No Gemini fallback exists in the current meeting AI adapter

Source: `lib/openai.ts` localAiConfig/localAiChat and extractMeetingUpdates.

Reproduction: provide only synthetic GEMINI_API_KEY/GEMINI_MODEL settings, then call extractMeetingUpdates. It throws **AiNotConfiguredError (503)** requesting LOCAL_AI_BASE_URL/LOCAL_AI_TOKEN, with zero external requests.

The runtime type exposes Gemini fields, but the inspected adapter uses the local gateway exclusively. If that gateway lives on a powered-off laptop, this code has no alternative route. This does not establish which settings are deployed today; no secret/configuration values were inspected.

Recommendation: implement and validate an explicit hosted fallback or require an independently hosted gateway. Keep this separate from the cloud engineering queue, which has different hosting and credentials.

### P1 — Extraction throttling announces a retry without scheduling one

Source: `app/meeting-room.tsx` runAiAutomation/scheduleAiAutomation.

Reproduction using the actual extracted client handlers:
1. Set scheduled transcript count to 1 and processed count to 0.
2. Return HTTP 429 with AI_RATE_LIMITED from auto-extract.
3. The error path moves processed count to 1, sets the cooldown and displays an automatic-retry notice.
4. No timer is registered in finally because scheduled and processed counts are equal.
5. A subsequent poll with the same transcript count also registers no timer.

Extraction can remain idle until a new transcript segment arrives. Recommendation: retain the failed count as pending and schedule a bounded retry after the cooldown; test unchanged-count recovery.

### P2 — Email network exceptions retain an unusable challenge

Source: `app/api/auth/request-code/route.ts` and `lib/email.ts`.

Reproduction:
1. Request a signup code with synthetic configured email settings.
2. Make the stubbed email fetch throw a network exception.
3. Observe HTTP **500** with one unused authCodes row retained.
4. Repeat immediately: observe **429** cooldown, even though no code was delivered.

The cleanup handles a returned failed/not_configured result, but not a thrown delivery error.
Recommendation: handle send failures/exceptions uniformly, clean up the challenge and return an appropriate retryable response. Preserve request rate limiting.

## Journey coverage

| Journey | Verified with fixtures | Not verified |
| --- | --- | --- |
| Sign-up/sign-in | Request + correct-code verification creates session; cookie security flags; missing-email configuration cleanup; network failure/cooldown | Real mailbox delivery, deployed D1 schema, browser cookie navigation |
| Meeting join | Guest remains pending; pending guest cannot add transcript; missing session secret rejected; host admitted | Camera/microphone permissions, two-browser WebRTC, iPhone audio, real host admission UI |
| Transcript to tasks | Host transcript insert and owner extraction produce one pending_acceptance task using stubbed AI; gateway failure and 429 retry behaviour | Live speech recognition, genuine model accuracy, production storage, browser task refresh |

The existing `npm test` script builds the app and checks rendered preview metadata. That is not a critical-journey acceptance suite. It was inspected but **not run** in this audit; no application build was claimed.

## Remaining acceptance blocker

A complete end-to-end audit still requires an isolated Cloudflare-compatible D1/R2 runtime and two browser sessions with media permissions, plus safe test email/AI adapters. Those facilities were not exercised here. The full journey-audit task should remain **Blocked**, with this PR supplying partial evidence rather than a claim of completed product validation.

## Suggested next work

1. Fix unchanged-count AI retry scheduling with a behaviour-focused regression test.
2. Separate durable speech capture from optional AI normalisation.
3. Handle email-delivery exceptions without leaving a failed challenge.
4. Establish the isolated browser/runtime acceptance harness before offering a pilot.

No fixes, merges or deployments were performed by this PR.
