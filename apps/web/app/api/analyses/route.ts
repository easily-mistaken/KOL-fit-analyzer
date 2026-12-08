import {
  AnalysisRequestInputSchema,
  SCORING_VERSION,
  err,
  ok,
  resolveReuseWindowSeconds,
  type AnalysisRequestInput,
  type ApiResponse,
  type JobStatus,
} from "@kol-fit/shared";
import { prisma } from "@kol-fit/db";
import { enqueueAnalysisRun } from "@kol-fit/queue";

import {
  clampLimit,
  listAnalyses,
  type AnalysisListResponse,
} from "@/lib/analyses-list";
import { getCurrentUser } from "@/lib/auth";
import { buildFirstRunNotification, notifyOperator } from "@/lib/notify";
import { ensureOwnerId, getOwnerId } from "@/lib/owner";
import { getClientIpHash } from "@/lib/client-ip";
import { checkAnalysisRateLimit, lockAnalysisCreation } from "@/lib/rate-limit";
import { checkTierGate } from "@/lib/tier-gate";

// Prisma + the pg driver adapter require the Node.js runtime (not Edge).
export const runtime = "nodejs";
// The list reflects live job state as it changes; never cache/prerender it.
export const dynamic = "force-dynamic";

/**
 * GET /api/analyses
 *
 * Read-only, paginated list of saved analyses (newest first). Returns summary
 * columns only — never the heavy report JSON. `?limit` (1..100, default 25) and
 * `?cursor` (an AnalysisRequest.id) drive cursor pagination. Pagination noise is
 * clamped/ignored rather than rejected.
 */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const limit = clampLimit(url.searchParams.get("limit"));
  const cursor = url.searchParams.get("cursor") || undefined;

  try {
    const ownerId = await getOwnerId();
    const data = await listAnalyses({ limit, cursor, ownerId });
    return Response.json(ok(data) as ApiResponse<AnalysisListResponse>, {
      status: 200,
    });
  } catch (error) {
    console.error("[GET /api/analyses] failed to list analyses:", error);
    return Response.json(
      err("internal_error", "Failed to load analyses.") as ApiResponse<AnalysisListResponse>,
      { status: 500 }
    );
  }
}

type AnalysisCreated = {
  id: string;
  jobId: string;
  status: JobStatus;
  createdAt: string;
  // True when this response points at an existing recent report instead of a
  // freshly created run (instant reuse, Unit 41).
  reused?: boolean;
};

function json(body: ApiResponse<AnalysisCreated>, status: number): Response {
  return Response.json(body, { status });
}

/**
 * Instant reuse (Unit 41): finds this owner's most recent COMPLETED analysis for
 * the EXACT same pair + brief within the freshness window. Every brief field is
 * matched (null-for-null), so changing any single input produces a genuinely
 * new run rather than silently reusing a differently-scoped report. Returns null
 * when there is no reusable match. Scoped to `ownerId` so one user never sees
 * another's report (anonymous history is reassigned to the user on login, so
 * this match survives the login boundary).
 *
 * Also matched on `scoringVersion`: inputs alone are NOT identity, because the
 * same inputs score differently after an algorithm change. Without this, a
 * scoring ship silently keeps serving the previous algorithm's report to anyone
 * who already ran that pair — the 2026-07-18 v3 incident, which had to be worked
 * around by disabling reuse entirely. Reports written before the column existed
 * are null and therefore never match, which is the intended behaviour.
 */
async function findReusableAnalysis(
  ownerId: string,
  input: AnalysisRequestInput,
  windowSeconds: number
): Promise<AnalysisCreated | null> {
  const cutoff = new Date(Date.now() - windowSeconds * 1000);
  const existing = await prisma.analysisRequest.findFirst({
    where: {
      ownerId,
      createdAt: { gte: cutoff },
      orgHandle: input.orgHandle,
      kolHandle: input.kolHandle,
      websiteUrl: input.websiteUrl ?? null,
      docsUrl: input.docsUrl ?? null,
      productCategory: input.productCategory ?? null,
      targetUser: input.targetUser ?? null,
      campaignGoal: input.campaignGoal ?? null,
      stage: input.stage ?? null,
      region: input.region ?? null,
      report: { is: { status: "COMPLETED", scoringVersion: SCORING_VERSION } },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      createdAt: true,
      job: { select: { id: true, status: true } },
    },
  });
  if (!existing?.job) return null;
  return {
    id: existing.id,
    jobId: existing.job.id,
    status: existing.job.status,
    createdAt: existing.createdAt.toISOString(),
    reused: true,
  };
}

// Flattens Zod issues into a single concise, human-readable message.
// We never return the raw Zod error object.
function formatIssues(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): string {
  return error.issues
    .map((issue) => {
      const field = issue.path.join(".") || "body";
      return `${field}: ${issue.message}`;
    })
    .join("; ");
}

/**
 * POST /api/analyses
 *
 * Creates one analysis: validates the input, persists an AnalysisRequest plus
 * its AnalysisJob (QUEUED) in a single atomic write, then enqueues the
 * `analysis.run` pg-boss job and records its id on AnalysisJob.pgBossJobId. It
 * does not run analysis or create a report (Unit 07).
 */
export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(err("validation_error", "Invalid JSON body"), 400);
  }

  const parsed = AnalysisRequestInputSchema.safeParse(body);
  if (!parsed.success) {
    return json(err("validation_error", formatIssues(parsed.error)), 400);
  }
  const input = parsed.data;

  try {
    // Tag the analysis with the browser's anonymous owner (sets the cookie on
    // first submit), so it can be scoped to them later.
    const ownerId = await ensureOwnerId();

    // Instant reuse (Unit 41): if this owner already ran this EXACT pair + brief
    // and the report completed within the reuse window, return that report
    // instead of re-running the 5-7 min pipeline. Deliberately BEFORE the tier
    // gate + rate limit: re-viewing an answer you already ran must never be
    // blocked by, or consume, your analysis quota. Creates nothing, calls no
    // external API. `0` (env) disables reuse.
    const reuseWindow = resolveReuseWindowSeconds(process.env);
    if (reuseWindow > 0) {
      const reused = await findReusableAnalysis(ownerId, input, reuseWindow);
      if (reused) {
        return json(ok(reused), 200);
      }
    }

    // Tiered access funnel (Unit 34): 3 lifetime anonymous → login → 10
    // lifetime per account → concierge tier. Runs BEFORE the daily abuse
    // limit so the funnel message wins.
    //
    // Abuse & cost controls (Unit 26): refuse over-limit creations before doing
    // any work. count() reads (+ optional spend sum) against saved records, not
    // analysis work. Kept inside the try so DB errors fall to the 500 path.
    //
    // Both are count-then-create, so the checks and the insert share one
    // transaction that first takes an advisory lock on the owner (and the IP
    // when known). Parallel POSTs from one browser or network then run one at
    // a time and each sees the rows the previous one created, instead of all
    // reading the same count and all passing.
    const user = await getCurrentUser();
    const clientIpHash = await getClientIpHash();
    const outcome = await prisma.$transaction(
      async (tx) => {
        await lockAnalysisCreation(tx, ownerId, clientIpHash);

        const tier = await checkTierGate(ownerId, Boolean(user), tx);
        if (!tier.allowed) {
          return {
            refused: json(
              err(tier.code, tier.message),
              tier.code === "login_required" ? 401 : 403
            ),
            created: null,
          };
        }

        const decision = await checkAnalysisRateLimit(ownerId, clientIpHash, tx);
        if (!decision.allowed) {
          return {
            refused: json(err("rate_limited", decision.message), 429),
            created: null,
          };
        }

        const created = await tx.analysisRequest.create({
          data: {
            ownerId,
            clientIpHash,
            orgHandle: input.orgHandle,
            kolHandle: input.kolHandle,
            websiteUrl: input.websiteUrl ?? null,
            docsUrl: input.docsUrl ?? null,
            productCategory: input.productCategory ?? null,
            targetUser: input.targetUser ?? null,
            campaignGoal: input.campaignGoal ?? null,
            stage: input.stage ?? null,
            region: input.region ?? null,
            // workspaceId omitted -> null (single internal workspace; null = default)
            job: { create: {} }, // AnalysisJob.status defaults to QUEUED
          },
          include: { job: true },
        });
        return { refused: null, created };
      },
      // Waiting on the lock happens inside the transaction, so allow for a
      // few queued same-owner requests ahead of this one.
      { maxWait: 10_000, timeout: 20_000 }
    );

    if (outcome.refused) return outcome.refused;
    const { created } = outcome;

    // A browser's FIRST analysis is a new user arriving — worth an alert. Every
    // subsequent run is not, so this fires only when the count is exactly 1
    // (the row just created). Counted AFTER the insert, against committed
    // state.
    //
    // A RAW count, deliberately not countLifetimeAnalyses(): that one excludes
    // FAILED jobs because quota should not punish a failure, but here that
    // would re-fire "new visitor" for someone whose first run failed and who
    // came back to retry — the one user we least want to greet as a stranger.
    //
    // Best-effort and detached: an alert must never delay or fail the analysis
    // it is reporting on. `user` is reused from the tier gate above rather than
    // re-resolved, so this costs one count() and nothing else.
    void (async () => {
      try {
        const priorRuns = await prisma.analysisRequest.count({ where: { ownerId } });
        if (priorRuns !== 1) return;
        await notifyOperator(
          buildFirstRunNotification({
            orgHandle: input.orgHandle,
            kolHandle: input.kolHandle,
            email: user?.email ?? null,
          }),
          // A first run is activity, not a lead: Telegram only, so the
          // operator's inbox is kept for people who asked for something.
          { email: false }
        );
      } catch {
        /* swallow: an alert must never affect the analysis it reports on */
      }
    })();

    // job is always present (created above), but the generated relation type is
    // nullable; guard defensively rather than assert.
    if (!created.job) {
      throw new Error("AnalysisJob was not created");
    }
    const jobId = created.job.id;

    // Records are committed; now enqueue the background job.
    let pgBossJobId: string;
    try {
      pgBossJobId = await enqueueAnalysisRun({ requestId: created.id, jobId });
    } catch (enqueueError) {
      console.error("[POST /api/analyses] enqueue failed:", enqueueError);
      // Mark the job FAILED so it is not a silent orphaned QUEUED job.
      try {
        await prisma.analysisJob.update({
          where: { id: jobId },
          data: {
            status: "FAILED",
            errorCode: "enqueue_failed",
            failedAt: new Date(),
          },
        });
      } catch (markError) {
        console.error(
          "[POST /api/analyses] failed to mark job FAILED after enqueue failure:",
          markError
        );
      }
      return json(
        err("internal_error", "Failed to enqueue the analysis job."),
        500
      );
    }

    // Best-effort: store the pg-boss job id. The job is already enqueued and
    // will run, so a failure here is non-fatal (the id is only a debug link).
    try {
      await prisma.analysisJob.update({
        where: { id: jobId },
        data: { pgBossJobId },
      });
    } catch (updateError) {
      console.error(
        "[POST /api/analyses] failed to store pgBossJobId (job still enqueued):",
        updateError
      );
    }

    return json(
      ok({
        id: created.id,
        jobId,
        status: created.job.status,
        createdAt: created.createdAt.toISOString(),
      }),
      201
    );
  } catch (error) {
    // Never leak DB/driver errors, stack traces, or secrets to the client.
    console.error("[POST /api/analyses] failed to create analysis:", error);
    return json(
      err("internal_error", "Failed to create the analysis request."),
      500
    );
  }
}
