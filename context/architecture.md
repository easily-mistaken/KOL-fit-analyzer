# Architecture Context

## Architecture Summary

OverlapX should be built as a serious but lean modular system. It should support deep analysis, background jobs, saved reports, provider abstraction, and future agency workflows without requiring expensive enterprise infrastructure at the start.

The architecture is a TypeScript modular monolith with a separate worker process:

- Next.js web app for UI and lightweight API routes
- Node.js worker for long-running analysis jobs
- Supabase Postgres as the primary database
- Prisma as ORM
- pg-boss for Postgres-backed background jobs
- TwitterAPI.io as the first Twitter/X data provider
- OpenAI as the first LLM provider, behind an abstraction

Do not run deep analysis inside Next.js request/response handlers. API routes create jobs. Workers execute jobs.

## Site Routing (Unit 54)

`apps/web` serves two surfaces from one Next.js app, split by route group:

- `app/(agency)/` : the agency site at `/`, `/work`, `/work/[slug]`, `/pricing`, `/about`, `/contact`, the service pages (`/launch-videos`, `/crypto-video-production`, `/ai-video-production`, Unit 55), `/guides` and `/guides/[slug]` (Unit 56) and `/free-video-idea` (Unit 57). Static, no auth, outside the auth middleware; the only DB use is the free video idea form, which posts to `/api/video-ideas` (table `VideoIdeaRequest`, admin queue `/admin/video-ideas`). Every agency page is prerendered and its clean-URL HTML is cached at the Cloudflare edge for a day (purged on every deploy; see DEPLOY.md); `/work` reads its `?style=` filter in the browser (`components/agency/work-filter.tsx`) so it stays static. Always dark (`data-theme="dark"` on its subtree). Content comes from typed data in `apps/web/lib/agency/` (`content.ts` for copy/pricing/contact, `work.ts` for projects, clients, testimonials, team); no CMS.
- `app/(product)/` : the AppShell surface (light default + toggle): the Creator Fit tool under `/creator-fit/*`, `/admin/*`, `/privacy`, `/terms`. This layout is `force-dynamic` (per-request auth in the nav).
- `app/deck/` : the brochure, built from the same `lib/agency` data, exported to PDF by `scripts/export-deck.mjs` (headless Chrome).
- Unchanged at the root: `/api/*`, `/auth/callback` (so the Supabase redirect allowlist did not change).
- Old tool paths (`/analyses`, `/r`, `/login`, `/upgrade`, `/detailed`, with subpaths) 308-redirect to `/creator-fit/...` via `next.config.mjs`. Shared `/r/<token>` links therefore keep working.

**Invariant:** agency social proof (clients, metrics, testimonials, team) renders only from real entries in `lib/agency/work.ts`; empty lists render nothing, and the empty portfolio shows unattributed category previews. No invented clients or numbers.

## Stack

| Layer | Technology | Role |
| --- | --- | --- |
| Package manager | pnpm + pnpm workspaces | Monorepo dependency management and workspace-aware scripts |
| Web framework | Next.js + TypeScript | Dashboard, forms, report pages, API route handlers |
| UI | Tailwind CSS + shadcn/ui | Consistent SaaS-style interface and reusable components |
| Database | Supabase Postgres | Primary relational storage for requests, jobs, reports, profiles, evidence, and analysis outputs |
| ORM | Prisma | Typed database schema, migrations, and main CRUD access |
| Background jobs | pg-boss | Postgres-backed job queue for analysis jobs without requiring Redis at the start |
| Worker runtime | Node.js + TypeScript | Executes long-running analysis jobs outside HTTP request lifecycle |
| X/Twitter data | TwitterAPI.io | First provider for profiles, tweets, replies, quotes, retweeters, followers where available |
| X/Twitter provider abstraction | Custom package | Allows switching to Official X API, Bright Data, Apify, or other providers later |
| LLM | OpenAI first | Classification, reasoning, and final report generation |
| LLM provider abstraction | Custom package | Allows switching or comparing OpenAI, Claude, Gemini, or other models later |
| Validation | Zod | Runtime validation for API inputs, provider responses, LLM outputs, and internal schemas |
| Deployment | Single always-on container (Railway/Render/Fly) + Supabase | **One service** runs web + worker together via `pnpm start` (`scripts/start.mjs` supervises both child processes; either exiting takes the container down for a clean restart). Database on Supabase. Not plain Vercel serverless — the worker must stay alive to drain the queue. See `DEPLOY.md`. |
| Storage later | Supabase Storage or S3-compatible storage | Optional storage for raw large API payloads and generated exports |
| Vector search later | pgvector | Optional semantic memory for KOL intelligence and historical matching |

## Repository Structure

Use a monorepo-style structure even if all code lives in one repository.

```txt
apps/
  web/                 # Next.js app, pages, API routes, report UI
  worker/              # Node.js worker process for pg-boss jobs

packages/
  db/                  # Prisma schema, Prisma client, database helpers
  queue/               # pg-boss setup, enqueue helpers, job-name constants, job-payload schemas
  twitter/             # Twitter/X provider interface and TwitterAPI.io implementation
  llm/                 # LLM provider interface and OpenAI implementation
  analysis/            # Analysis pipeline orchestration
  scoring/             # Deterministic scoring logic and score weights
  shared/              # Shared types, constants, Zod schemas, enums

context/
  specs/               # Build plan and unit specs
```

If a simpler single-app setup is used initially, the same boundaries must still be preserved through folders/modules.

The repository is a pnpm workspace (`pnpm-workspace.yaml` at the root covering `apps/*` and `packages/*`). Git is initialized as part of Unit 01 with a standard `.gitignore`; no commits are made unless explicitly requested.

## System Boundaries

- `apps/web/` — Owns user-facing UI, forms, report pages, polling/status display, and route handlers. Must not own scoring logic, provider logic, or long-running analysis logic.
- `apps/web/app/api/` — Owns lightweight request handlers. API routes validate input, enforce auth when added, create jobs, fetch report status, and return report data. They must not execute full analysis jobs.
- `apps/worker/` — Owns the long-running worker process. It starts pg-boss, registers job handlers, executes analysis jobs, updates job/report status, and handles retries/errors.
- `packages/db/` — Owns Prisma schema, migrations, Prisma client, database models, and database access helpers.
- `packages/queue/` — Owns the pg-boss queue boundary: queue setup/lifecycle, enqueue helpers, job-name constants, and job-payload schemas. Isolates pg-boss so a future BullMQ swap is package-internal. Used by `apps/web` (enqueue) and `apps/worker` (consume). Uses the direct (non-pooled) database connection.
- `packages/twitter/` — Owns Twitter/X data provider interfaces and implementations. No UI, scoring, or report generation logic belongs here.
- `packages/llm/` — Owns LLM provider interfaces, model call helpers, structured-output validation, and provider-specific adapters.
- `packages/analysis/` — Owns the orchestration pipeline that combines org analysis, KOL analysis, audience analysis, scoring, and final report generation.
- `packages/scoring/` — Owns deterministic scoring functions, weights, risk calculations, audience-overlap calculations, and scoring tests.
- `packages/shared/` — Owns shared Zod schemas, TypeScript types, enums, constants, and normalized response shapes.
- `context/` — Owns product, architecture, UI, code standards, workflow, progress, and spec documentation. Context files must be kept in sync with implementation decisions.

## Data Flow

```txt
User submits analysis form
↓
Next.js API validates input
↓
API creates AnalysisRequest + AnalysisJob in Postgres
↓
API enqueues pg-boss job
↓
Worker picks job
↓
Worker fetches org/KOL/audience data through provider interfaces
↓
Worker stores normalized snapshots/evidence summaries
↓
Analysis pipeline classifies and scores
↓
LLM generates structured reasoning and report
↓
Worker validates report JSON and saves final report
↓
Frontend polls status and renders report
```

## Storage Model

### Database: Supabase Postgres

Store structured product data:

- users/workspaces later
- analysis requests
- analysis jobs
- organization snapshots
- KOL snapshots
- fetched tweet metadata summaries
- engaged account samples
- audience classification summaries
- score breakdowns
- final report JSON
- report status and error metadata
- provider usage/cost metadata where possible

### Object Storage: Supabase Storage/S3 later

Use only when raw payloads become too large for the database or when exports are added.

Possible future storage:

- raw API payload JSON files
- exported reports
- generated PDFs
- large evidence bundles

### Cache

Do not add Redis initially.

Use database-backed caching first:

- cache fetched profiles by handle
- cache recent tweet snapshots with timestamps
- cache report results

Add Redis/BullMQ only when Postgres-backed jobs become a bottleneck.

**Implemented (Unit 19):** Twitter/X provider reads are cached in the
`ProviderCache` table (a generic key/value store: `key`, `provider`, `payload`
JSON, `fetchedAt`, `expiresAt`). Caching lives worker-side in `@kol-fit/cache`
as a `withTwitterCache(provider, store, config)` decorator so the pipeline
(`@kol-fit/analysis`) stays pure and db-free. Cache keys are versioned per
operation (`tw:v1:profile:<handle>`, `tw:v1:tweets:<handle>:<limit>`,
`tw:v1:replies|tweetReplies|tweetQuotes|retweeters|followers:...`); the stored
value is the normalized shared-type output, never raw payloads (Invariant 15).
The decorator is **miss-safe**: any store error is treated as a miss/no-op and
never fails an analysis. TTLs: profiles 24h (`CACHE_TTL_PROFILE_SECONDS`),
tweets/engagement 6h (`CACHE_TTL_SECONDS` / `CACHE_TTL_TWEETS_SECONDS`).
`CACHE_ENABLED=false` disables caching (full pass-through). Expired rows are
deleted lazily on read miss. `searchTweets` is not cached.

**Freshness probe (Unit 48):** `getLatestTweets` (optional provider capability,
one timeline page) is cached under its own key (`probe:`) on a deliberately
SHORT TTL (`CACHE_TTL_PROBE_SECONDS`, default 6h, NOT inherited from the base
TTL). It feeds only the activity signal (days since last original post), so
raising the bulk tweet TTL for cost — prod runs 30 days — can never make an
active creator look dormant. Cost: at most one extra request per analysis.

**Implemented (Unit 23) — cross-analysis classification reuse:** the expensive
LLM classifications are also cached in `ProviderCache` (`provider: "llm"`) via a
`withLlmCache(provider, store, config)` decorator, so re-analyses reuse them
(`A×B` then `D×B` reuses the KOL's audience + content classification; `A×B` then
`A×C` reuses the org classification). Keys are **content-addressed** — a
sha-256 of the call's actual inputs + model under a versioned `cls:v1:`
namespace (`content`: handle + sorted post/reply ids; `audience`: sorted
engaged-account ids+sources + `OPENAI_AUDIENCE_CLASSIFICATION_LIMIT`; `org`:
handle + brief + website hash) — so a cached result is served **only** for
identical inputs (no staleness/mismatch risk, no cross-pair leakage). Cached
payloads are re-validated against their Zod schema on read (miss on drift), the
decorator is miss-safe, and **`generateFitReport` is pair-specific and never
cached**. TTL defaults to 14 days (`CLASSIFICATION_CACHE_TTL_SECONDS`, per-kind
overridable; `CLASSIFICATION_CACHE_ENABLED=false` disables). Classification
cache hits/misses are recorded in the LLM `ProviderUsageLog.meta`.

**Lead capture + operator CRM (Unit 44):** `Lead` holds one row per captured
email (upserted, never duplicated). `/admin/people` merges it with `User` and
`DetailedReportRequest` on lowercased email so an operator sees one row per
human. Nothing in this path sends mail — there is no mail sender in the
codebase — so capture copy promises human follow-up only, and the operator ping
rides the existing Telegram channel in `lib/notify.ts`.

**Self-serve allowance raise (Unit 47):** `User.analysisLimit` is a nullable
per-user override on the lifetime tier (null = the env/default 10). A signed-in
user who has used their analyses raises a `LimitRaiseRequest` for the next
ladder rung (`nextLimitTier`: 10 → 25 → 50, cap 50, in `@kol-fit/shared`); the
operator approves at `/admin/upgrades`, which writes `User.analysisLimit` (only
ever raises, never lowers). `checkTierGate` and `/api/analyses/quota` read the
override via `getUserAnalysisLimit`, so the raise takes effect on the next run.
The request also captures one-or-more review-contact channels (Telegram / email
/ other) and pings the operator over the same Telegram channel. Signed-in only —
a durable allowance can't live on a resettable cookie.

**Load-bearing constraint — the audience key is brand-independent.** It hashes
accounts + limit + model and *nothing about the requesting brand*, which is the
entire reason one creator's engaged audience is classified once and reused by
every brand that analyses them. So the per-account audience vocabulary must stay
a FIXED enum: making it brand-specific (letting the model invent buckets per
brand) would void this cache, re-run the most expensive LLM step for every
brand, and make scores incomparable across analyses. Anything brand-relative
belongs on the **org** classification instead — that call is cheap, per-brand,
and already cached separately. `targetRoles` / `targetDomains` (Unit 43) are the
worked example: the audience is labelled brand-independently and cached once,
and the brand-specific judgement happens at SCORING time by matching those
labels against the org's targets. Caching lives
worker-side (`packages/cache` + `buildProviders`); the pipeline and providers
stay `@kol-fit/db`-free.

## Suggested Database Models

Initial models should include at least:

```txt
AnalysisRequest
AnalysisJob
OrgSnapshot
KolSnapshot
EngagedAudienceSample
AudienceClassificationSummary
ScoreBreakdown
AnalysisReport
ProviderUsageLog
```

Optional later:

```txt
User
Workspace
WorkspaceMember
KolProfileMemory
OrgProfileMemory
ReportExport
```

## Auth and Access Model

### Initial Internal Version

Auth is out of scope for the first build. Do not install Clerk, Supabase Auth, or any auth library yet.

Assume a single internal workspace for now — there is no login, no multi-tenant isolation.

**Anonymous per-browser ownership (Unit 25):** as a pre-auth stand-in for "see only your own reports," each `AnalysisRequest` carries a nullable `ownerId` set from a private `kolfit_owner` cookie (a random id created on first submit, `apps/web/lib/owner.ts`). The reports list and each report/deliver route are scoped to the cookie's owner; a non-owner (or no cookie) gets an empty list / a 404 (404 not 403, so existence isn't leaked). Limits (honest, pre-auth): per-browser/device only — clearing cookies or switching devices loses visibility, and pre-Unit-25 reports (null `ownerId`) are not shown. Real cross-device ownership is the future auth unit; `ownerId` maps cleanly onto a real user id then. The **caches (`ProviderCache`) are deliberately NOT owner-scoped** — they key on handle/inputs and are shared across everyone (public-account classifications; no user-private data), so cost savings are shared while report *visibility* is scoped.

Even though auth is skipped initially, the database schema must not block adding users/workspaces later:

- `AnalysisRequest` and `AnalysisReport` should carry a nullable `workspaceId` (or equivalent) field from the first schema onward, even though it is unused/always-null in the first build.
- No query logic should assume a hardcoded single-tenant shortcut that would need to be rewritten; it should simply filter by `workspaceId IS NULL` or a default workspace row until real workspaces exist.

**Admin panel (Unit 27):** a read-only operator surface at `/admin` (overview,
analyses across **all** owners, captured email/Telegram leads, provider spend).
It is gated by a **single shared password** read from `ADMIN_PASSWORD`, not by a
user system: `POST /api/admin/session` verifies the password in constant time and
sets an httpOnly `kolfit_admin` cookie holding `<expiresAt>.<hmac>`, an HMAC
keyed by `APP_SECRET` + the password over the expiry; every admin page/route
checks the signature and that the 12h expiry has not passed
(`apps/web/lib/admin/auth.ts`). Login attempts are throttled per client IP: 5
wrong passwords in 15 minutes lock that IP out for 15 minutes (in memory,
`apps/web/lib/admin/login-throttle.ts`; the site is one Next.js process). **Fail-closed:** with
`ADMIN_PASSWORD` unset the panel is disabled entirely (pages render a "not
configured" notice, the session route 404s), so it is never open by default;
rotating the password invalidates all sessions. A valid admin session is the one
documented exception to Unit 25 owner scoping — it may read any report via
`GET /api/analyses/[id]` (a non-owner without it still gets 404). The panel adds
**no new data collection**: it only reads `AnalysisRequest`, `AnalysisJob`,
`Report`, `DetailedReportRequest`, `LimitRaiseRequest`, and `ProviderUsageLog`.
Its mutations are limited to **operator queue decisions** on requests users
raised themselves — detailed-report status (Unit 35) and allowance-raise
approve/decline (Unit 47, which writes `User.analysisLimit`); it never
deletes/re-runs/exports analyses or reports. This is a shared-secret gate for an
internal tool, not an identity system — real accounts/roles remain the future
auth unit.

### User Authentication (Unit 28)

Real per-user identity now exists behind a small **auth seam**, mirroring the
Twitter/LLM provider abstractions. The seam has two modes selected purely by env
(`resolveAuthMode`, `@kol-fit/auth`): **dev** (default) and **supabase**.

- **`@kol-fit/auth`** is the pure, framework-agnostic auth core (no Next, Prisma,
  Supabase, or zod — no runtime dependencies; dist-testable like
  `resolveAbuseLimits`). It owns `resolveAuthMode` (→ `supabase` iff both
  `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set, else
  `dev`) plus the `AuthUser`/`AuthMode`/`AuthEnv` types.
- **Dev mode (no Supabase env):** anonymous-only — there is no sign-in. `/login`
  shows a "not configured" notice and `/auth/callback` redirects to `/login`.
  History is scoped to the browser's `kolfit_owner` cookie.
- **Supabase mode (Google sign-in, live-verified):** the sole login path is
  Google OAuth via `/auth/callback`, which exchanges the code, mirror-upserts the
  local `User`, and claims the anonymous history. The `apps/web/lib/auth/supabase.ts`
  adapter + `apps/web/middleware.ts` are built to the current official
  `@supabase/ssr` App-Router pattern (`createServerClient({ cookies: { getAll, setAll } })`;
  the server user is read via **`getClaims()`**, never `getSession()`; middleware
  refreshes the session). It is fully **isolated behind `resolveAuthMode()`** —
  `@supabase/ssr` is only ever reached via dynamic `import()` inside supabase-mode
  branches, so the dev runtime never loads it, and the middleware is a **no-op in
  dev mode**. Its matcher covers only the surfaces that read the session
  (`/creator-fit`, `/admin`, `/api`, `/auth`, `/privacy`, `/terms`); the agency
  pages never run it, so portfolio visitors never pay for Creator Fit sign-in. `apps/web/lib/auth/*` holds the web glue (`supabase`,
  `current-user`, `claim`, `index`). `DELETE /api/auth/session` signs out.
- **Anonymous + claim (not hard-gated):** anonymous use stays. The key elegance
  is that **the ownership id simply *becomes* the user id when signed in**:
  `apps/web/lib/owner.ts` (`getOwnerId`/`ensureOwnerId`, same names) now returns
  the signed-in user id when present, else the anonymous `kolfit_owner` cookie —
  so all existing call sites (list/read + per-owner rate limit) get
  per-user scoping and per-user rate limiting automatically. Logging in **claims**
  the current cookie's reports: `claimAnonymousReports` re-assigns
  `AnalysisRequest.ownerId` from the cookie id to the user id (best-effort, logs
  count only). Clearing the anon cookie no longer resets the per-user rate limit
  once signed in.
- **Schema:** an additive `User` model (`id` cuid in dev / the Supabase auth UUID
  in supabase mode, unique `email`, `createdAt`, `lastLoginAt`).
  `AnalysisRequest.ownerId` stays a **nullable free string** holding *either* a
  cookie id or a `User.id` — deliberately **no foreign key** (existing
  cookie-owned rows would violate it). Applying it is a `prisma db push` the
  operator must run against their own DB.
- **UI:** a `/login` page + `login-form` (dev = email field; supabase = minimal
  magic-link/OAuth entry, verified at deploy) branching on a server-provided
  mode, and a user menu (signed-in email + Sign out, or a Sign in link) slotted
  into the top nav. The nav resolves the user server-side, so the app shell
  renders per-request (the root layout is `force-dynamic`).

The **admin** panel (Unit 27) is a **separate operator gate** (a shared
`ADMIN_PASSWORD`), unchanged by this unit — it is not part of the user identity
system. Secrets (`AUTH_SESSION_SECRET`, Supabase keys) are read only from env and
never logged or returned.

### Future SaaS/Agency Version

When auth is added:

- Every user signs in through Clerk or Supabase Auth.
- Reports belong to a user or workspace.
- Users can only read reports they own or reports in workspaces they belong to.
- Mutations must enforce auth and ownership before writing data.
- Public share links, if added, must use explicit share tokens and read-only access.

## Background Job Model

Use pg-boss for background work.

Job types:

- `analysis.run` — executes one org-vs-KOL analysis
- future: `analysis.retry`
- future: `report.export`
- future: `provider.refresh-profile`

Worker responsibilities:

1. Load pending jobs.
2. Mark job status as running.
3. Fetch all required data through provider interfaces.
4. Store normalized evidence and snapshots.
5. Run deterministic scoring.
6. Call LLM for classification/report generation.
7. Validate LLM output.
8. Save final report.
9. Mark job complete or failed.
10. Store error details without leaking secrets.

### Error Handling & Failure Taxonomy (Unit 21)

Failures are made understandable and safe without leaking internals:

- The worker maps any thrown pipeline/provider error to a **stable, user-facing `AnalysisErrorCode`** via `classifyAnalysisError` (`apps/worker/src/errors.ts`): `TwitterApiError`/`OpenAiError` are mapped by their `.code` to slugs like `twitter_not_found`, `twitter_rate_limited`, `llm_invalid_output`, `llm_auth`, …; anything unrecognized → `analysis_failed`.
- Each code has a **fixed, safe, human-friendly message**. Only these codes/messages are persisted (`AnalysisJob.errorCode`/`errorMessage`) and shown in the UI — raw provider/exception text, keys, URLs, and PII never reach the DB, logs, or client. Worker failure logs emit only the code + a bounded message string.
- **Retry metadata:** `AnalysisJob.attempts` is incremented on each QUEUED→RUNNING transition. Per-job errors stay isolated (a failure marks that job FAILED and is ack'd, so one bad job can't sink the pg-boss batch) and processing is idempotent (a COMPLETED job short-circuits). Automatic retry/backoff is **not** enabled yet (the handler does not re-throw to pg-boss) — deferred to a future `analysis.retry`.
- The failed report page renders the friendly message + code + attempt count + `failedAt`, and offers "start a new analysis" / "back to reports" (no re-enqueue endpoint yet).

### Abuse & Cost Controls (Unit 26)

`POST /api/analyses` is public and unauthenticated, yet each run fans out to real
paid TwitterAPI.io + OpenAI spend. Two DB-backed caps bound worst-case
denial-of-wallet exposure without new infrastructure (no Redis; matches the
"database-backed first" principle):

- **Per-owner, per-IP and global (spend-ceiling) caps** — before creating an
  analysis, `checkAnalysisRateLimit(ownerId, clientIpHash)`
  (`apps/web/lib/rate-limit.ts`) counts `AnalysisRequest`s over a rolling 24h
  window: per `ownerId` cookie (default 10 = `MAX_ANALYSES_PER_OWNER_PER_DAY`),
  per client IP (default 20 = `MAX_ANALYSES_PER_IP_PER_DAY`) and across all
  owners (default 200 = `MAX_ANALYSES_PER_DAY`). The per-IP cap exists because
  the owner cookie is client-controlled: a script that drops it gets a fresh
  owner per request. The IP comes from nginx's `X-Real-IP` (realip over
  Cloudflare's ranges, so it cannot be spoofed; IPv6 is counted per /64, the
  block one home or phone controls) and only an HMAC of it (`APP_SECRET`) is
  stored, on `AnalysisRequest.clientIpHash`
  (`apps/web/lib/client-ip.ts`); with no header (local dev) the cap is skipped. At/over either cap the route returns **HTTP 429**
  `rate_limited` with a safe message; the check is two `count()` reads (not
  analysis work), kept inside the route `try` so DB errors fall to the generic
  500 path. Limits resolve from env via `resolveAbuseLimits` (`packages/shared`).
- **Optional spend cap** — when `MAX_DAILY_SPEND_USD > 0` (default 0 = disabled),
  the check also sums `ProviderUsageLog.costUsd` over the same window and refuses
  once it reaches the budget. Failed runs log their partial provider usage too
  (`reportId` null), so a run that keeps failing late still counts.
- **Transient-failure retry** — the worker now retries transient provider
  failures (rate-limit/timeout/outage: `RETRYABLE_CODES` in
  `apps/worker/src/errors.ts`; auth/config/not_found/invalid_output/analysis_failed
  are terminal). On a retryable failure with attempts left
  (`ANALYSIS_MAX_ATTEMPTS`, default 3), the handler sets the job back to QUEUED and
  re-enqueues via a **delayed** `analysis.run` (`enqueueAnalysisRun(..,
  {startAfterSeconds})`, linear backoff of `ANALYSIS_RETRY_DELAY_SECONDS` ×
  attempt, default 60s) then acks the current delivery. It never re-throws out of
  the pg-boss batch, so per-job isolation and idempotency (COMPLETED
  short-circuits; upsert-by-`requestId`) are preserved. Exhausted/non-retryable/
  re-enqueue-failed cases mark the job FAILED as before.
- **Atomic job claims** — the retry route moves FAILED to QUEUED with a
  conditional `updateMany`, so concurrent retries enqueue once. The worker claims
  QUEUED (or RUNNING, i.e. a crashed run being redelivered) to RUNNING the same
  way and skips any other status, so a stale duplicate delivery never re-runs a
  FAILED job.
- **Stale-job sweep** — every 5 minutes (and at boot) the worker marks RUNNING
  jobs that started over 30 minutes ago FAILED with `analysis_stalled`
  (`apps/worker/src/stale-jobs.ts`), so a run orphaned by a crash or a lost
  FAILED write gets a retry button instead of polling forever. QUEUED jobs
  untouched for over an hour are re-enqueued, but only when pg-boss holds no
  pending or active job for them (a lost enqueue or an exhausted delivery);
  ones genuinely waiting behind others are left alone. Every `analysis.run`
  is sent with `expireInSeconds: 7200`, so jobs queued behind the in-process
  mutex no longer hit pg-boss's 15-minute default expiry (2026-12-08).
- **Input errors are terminal and named (2026-12-08):** `kol_not_found`,
  `kol_unanalyzable` (no posts, or only reposts) and `org_unresolvable`
  (`packages/shared/src/analysis-errors.ts`) are never retried; the failed
  screen names the handle and offers "Start a new analysis" instead of Retry.
  Empty profiles AND timeline together still count as a retryable outage
  (likely out of credits).
- **DB writes around a run are retried** (`apps/worker/src/db-retry.ts`, 5
  tries with backoff); a final failure is the retryable `storage_unavailable`,
  and a run that finds an already-saved COMPLETED report just marks the job
  COMPLETED instead of paying for the pipeline again.
- **Paid-call and cache guards (2026-12-08):** every paginated twitterapi.io
  call has a page budget of max(3, ceil(limit/20) x 3), capped at 200. The
  provider cache never stores null; an empty profile timeline or probe is
  kept 10 minutes at most (older empty rows read as a miss), while per-post
  engagement lists, replies and followers keep the full TTL even when empty.
  Only an explicit provider not-found yields `kol_not_found`; a null profile
  with an empty timeline, or a profile that lists posts with an empty
  timeline, is a retryable outage. Expired `ProviderCache` rows are
  deleted by the worker at boot and every 6 hours. The analysis tier gate,
  rate checks and create run in one transaction behind
  `pg_advisory_xact_lock` on the owner and IP hash, so parallel submissions
  cannot slip past the caps; manual retries are capped at 4 total attempts.
- **Operator alerts (2026-12-08)** (`apps/web/lib/notify.ts`): every lead alert goes by email to OPERATOR_EMAIL and, when a bot token is set, Telegram; a visitor's first analysis run is Telegram only. Visitors are never asked for Telegram: curated reports and free ideas go out as an X DM from @tanmayJain5114 (follow required, checked) or to a company email.
- **Operator reports (2026-12-08)** run in the worker on timers, each
  persisted in `AppState` so a restart never repeats one, and emailed through
  `apps/worker/src/operator-email.ts` (Resend): the daily unanswered-lead
  digest (`lead-digest.ts`, 04:00 UTC) and the monthly AI-visibility report
  (`ai-visibility.ts`, from 05:00 UTC on the 1st, key `ai_visibility_last`).
  The latter asks OpenAI's Responses API with `web_search` five fixed buyer
  questions plus one brand question, records whether OverlapX is named and
  which sites are cited, and adds 30-day lead and click counts (leads from AI
  assistants by referrer host or `utm_source`). It sends no visitor data to
  OpenAI. Manual run, from `apps/worker`: `node dist/ai-visibility-run.js [--send]`.
- **Provider-safety signposting** — the worker logs a one-line startup warning
  when LIVE providers (`TWITTER_PROVIDER=twitterapi` / `LLM_PROVIDER=openai`) are
  active; `.env.example` documents all caps with a public-endpoint warning.

Signed-in users' `ownerId` is their user id (Unit 28); anonymous use still keys
on the cookie, backed by the per-IP cap.

### Report Delivery (removed)

The original Unit 24 emailed a rendered PDF of the report (a `ReportDelivery`
row + a `report.deliver` pg-boss job + `@kol-fit/mail`/`@kol-fit/report-pdf`).
The report-page email-capture UI was retired in Unit 39.1, leaving the pipeline
unreachable, and the whole feature was removed on 2026-07-18 (packages, route,
queue job, DB table, mail env). Lead capture now flows solely through the
**detailed-report concierge** (Unit 35) — see below. Reports remain fully
viewable on screen; there is no automated email delivery.

## Analysis Depth and Cost Controls

Report depth is configurable, not hardcoded inline in pipeline stages. Centralize the following caps as named config constants (owned by `packages/shared` or a dedicated `packages/analysis` config module), with environment variable overrides where useful for local tuning:

| Cap | Default |
| --- | --- |
| KOL posts fetched | last 100 |
| KOL replies fetched | last 50 (if available) |
| Top KOL posts selected for deep analysis | 20, ranked by engagement |
| Replies fetched per selected post | up to 50 |
| Quote tweets fetched per selected post | up to 30 |
| Retweeters fetched per selected post | up to 50 (halved in Unit 29D — weakest signal, weighted 0.5 in the audience match) |
| Unique engaged accounts per report | 1,500 maximum |

These caps must be easy to change without touching pipeline logic, since they will be tuned as real API cost/rate-limit data comes in.

**Implemented (Unit 19):** the defaults live in `packages/shared` (`ANALYSIS_CAPS`),
and `resolveCaps()` in `packages/analysis` applies `ANALYSIS_*` environment
overrides (`ANALYSIS_KOL_POSTS_FETCHED`, `ANALYSIS_KOL_REPLIES_FETCHED`,
`ANALYSIS_TOP_POSTS_FOR_DEEP_ANALYSIS`, `ANALYSIS_REPLIES_PER_POST`,
`ANALYSIS_QUOTES_PER_POST`, `ANALYSIS_RETWEETERS_PER_POST`,
`ANALYSIS_MAX_UNIQUE_ENGAGED_ACCOUNTS`); invalid/non-positive values fall back
to the default. The worker calls `resolveCaps()` and passes the result into
`runAnalysis({ caps })`, keeping the pipeline pure.

Audience classification (the dominant LLM cost) is additionally capped by
`OPENAI_AUDIENCE_CLASSIFICATION_LIMIT` (default 300). When more unique engaged
accounts are collected than that limit, the OpenAI provider selects a
**representative deterministic sample** (`sampleAudienceAccounts`): the budget
is allocated proportionally across engagement sources (REPLY/QUOTE/RETWEET) via
largest-remainder rounding, and within each source group accounts are sorted by
a stable key and picked evenly-spaced — so the sample spans the whole group
rather than clustering at the front, and is identical across cached re-runs.

Provider usage is recorded per completed report in `ProviderUsageLog` (raw
request counts, LLM token in/out/total, cache hit/miss counts in `meta`).
`costUsd` is estimated only when `LLM_INPUT_COST_PER_MTOK` /
`LLM_OUTPUT_COST_PER_MTOK` are set; raw counts are always stored so cost can be
recomputed later. Mock providers report no usage, so no rows are written for
them. Usage logging is best-effort and never fails the job.

## Website/Docs Content Ingestion

Org website/docs URLs are optional manual-context inputs. Lightweight text ingestion of these URLs is in scope; a full crawler is not.

- Fetch only the single provided URL (website and/or docs), not linked pages.
- Enforce a strict response size limit and a strict request timeout; abort and degrade gracefully past either limit.
- Parse the fetched page into compact plain text (e.g. strip markup/scripts/styles) before it is used as org-classification input or stored as evidence.
- This is not a swappable provider (there is only ever one implementation, plain HTTP fetch + HTML-to-text), so it does not need a provider interface under `packages/twitter`-style abstraction. It lives as a small module inside `packages/analysis` (e.g. `packages/analysis/website/`), used during the organization data fetch stage.
- Failure or timeout must not fail the report; it must lower confidence on inferred organization fields per the existing invariant that missing optional data degrades confidence rather than breaking the report.

## Provider Abstractions

### Twitter/X Provider Interface

All Twitter/X calls must go through an interface, not direct calls from app/worker logic.

Required methods:

```ts
getUserProfile(handle: string)
getUserTweets(handle: string, limit: number)
getLatestTweets?(handle: string, limit: number) // optional freshness probe (Unit 48)
getUserReplies(handle: string, limit: number)
getTweetReplies(tweetId: string, limit: number)
getTweetQuotes(tweetId: string, limit: number)
getTweetRetweeters(tweetId: string, limit: number)
getFollowers(handle: string, limit: number)
searchTweets(query: string, limit: number)
```

First implementation:

```txt
TwitterApiIoProvider
```

Future implementations:

```txt
OfficialXProvider
BrightDataProvider
ApifyProvider
```

### LLM Provider Interface

All LLM calls must go through a provider abstraction.

Required capabilities:

```ts
classifyOrgProfile(input)
classifyKolContent(input)
classifyAudienceAccounts(input)
generateFitReport(input)
```

First implementation:

```txt
OpenAiProvider
```

Future implementations:

```txt
ClaudeProvider
GeminiProvider
LocalModelProvider
```

The model identifier must never be hardcoded in provider code. It is read from the `LLM_MODEL` environment variable and passed into the provider at construction/call time, so the model can be changed without a code change. The exact first model value is chosen during the live OpenAI provider unit (Unit 17), not before.

## Analysis Pipeline

The analysis pipeline should be split into stages:

1. Input normalization and validation
2. Organization data fetch
3. Organization classification
4. KOL data fetch
5. KOL content classification
6. Top-post selection
7. Engagement data fetch
8. Engaged account sampling
9. Audience classification
10. Deterministic scoring
11. Risk analysis
12. LLM report generation
13. Structured-output validation
14. Report persistence

Each stage should be testable and independently understandable.

## Invariants

1. API route handlers must not run long-lived analysis work. They may validate input, read/write lightweight records, enqueue jobs, and return status.
2. All Twitter/X data access must go through `packages/twitter/` provider interfaces.
3. All LLM calls must go through `packages/llm/` provider interfaces.
4. Scoring logic must not live in UI components or API route handlers. It belongs in `packages/scoring/`.
5. The worker must persist job status transitions: queued, running, completed, failed.
6. Every final report must include evidence/sample-size metadata and confidence level.
7. Manual org brief fields must take priority over inferred fields.
8. Missing optional data must lower confidence, not break the report unless required inputs are unavailable.
9. External input and provider responses must be validated with Zod before being trusted.
10. Secrets must only be read from environment variables and must never be committed, logged, or returned to the client.
11. Database writes must preserve enough state to debug failed jobs.
12. Report generation must return structured JSON validated before saving.
13. UI must render from saved report data, not recalculate scores client-side.
14. No feature outside the active spec should be implemented during a unit.
15. Raw provider payloads (Twitter/X or website/docs fetches) are not retained indefinitely. Only normalized entities, sample-size metadata, and the compact evidence JSON needed to explain a report are persisted. Full raw payload archival is out of scope for the first build.
16. Reports/requests must carry a nullable workspace/user reference from the first schema onward, even while auth is out of scope, so a single-internal-workspace assumption can later become real multi-user/workspace support without a breaking migration.
