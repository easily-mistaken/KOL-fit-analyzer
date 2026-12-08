import {
  resolveCaps,
  runAnalysis,
  type AnalysisRequestData,
} from "@kol-fit/analysis";
import { Prisma, prisma } from "@kol-fit/db";
import { AnalysisRunPayloadSchema, enqueueAnalysisRun } from "@kol-fit/queue";
import { SCORING_VERSION, type AnalysisProgress } from "@kol-fit/shared";

import { buildProviders, logProviderUsage } from "../providers.js";
import { classifyAnalysisError, decideRetry } from "../errors.js";
import { withDbRetry } from "../db-retry.js";

// Delay before re-delivering a job whose row could not even be loaded (DB
// blip). The delivery is acked, so pg-boss's own immediate retries don't burn
// out during the same blip; the stale-QUEUED sweep is the backstop.
const LOAD_FAILURE_REDELIVER_SECONDS = 60;

// Positive integer parse with a floor: valid finite >= min -> truncated int;
// else the default. Mirrors the env idiom used elsewhere in the repo.
function posIntMin(v: string | undefined, def: number, min: number): number {
  const n = Number(v);
  return Number.isFinite(n) && Math.trunc(n) >= min ? Math.trunc(n) : def;
}

/**
 * Processes one `analysis.run` job: validates the payload, loads the job +
 * request, drives QUEUED -> RUNNING -> COMPLETED/FAILED, runs the analysis
 * pipeline (@kol-fit/analysis), and upserts the resulting Report. Errors are
 * recorded on the AnalysisJob and swallowed (the job is ack'd) so one failure
 * does not sink the pg-boss batch.
 *
 * @param rawData  the pg-boss job payload (untrusted -> validated here)
 * @param pgJobId  the pg-boss job id (for logging only)
 */
export async function processAnalysisRun(
  rawData: unknown,
  pgJobId: string
): Promise<void> {
  const parsed = AnalysisRunPayloadSchema.safeParse(rawData);
  if (!parsed.success) {
    console.warn(
      `[worker] invalid analysis.run payload (pg-boss job ${pgJobId}); acking.`,
      parsed.error.issues
    );
    return;
  }
  const { requestId, jobId } = parsed.data;
  const attemptBase = parsed.data.attemptBase ?? 0;

  // Load the row with local retries. A DB blip here used to throw straight out
  // of the handler, so pg-boss burned its retries in seconds and the row sat
  // QUEUED forever. Now: retry locally, then re-deliver later, then (if even
  // that fails) leave it for the stale-QUEUED sweep.
  let job;
  try {
    job = await withDbRetry("load job", () =>
      prisma.analysisJob.findUnique({
        where: { id: jobId },
        include: {
          request: {
            include: { report: { select: { status: true, scoringVersion: true } } },
          },
        },
      })
    );
  } catch (loadError) {
    console.error(
      `[worker] could not load AnalysisJob ${jobId}; re-delivering in ${LOAD_FAILURE_REDELIVER_SECONDS}s:`,
      loadError instanceof Error ? loadError.message : String(loadError)
    );
    try {
      await enqueueAnalysisRun(parsed.data, {
        startAfterSeconds: LOAD_FAILURE_REDELIVER_SECONDS,
      });
    } catch {
      console.error(
        `[worker] re-delivery for AnalysisJob ${jobId} failed; the stale-QUEUED sweep will pick it up.`
      );
    }
    return;
  }

  if (!job || !job.request) {
    console.warn(
      `[worker] AnalysisJob ${jobId} (or its request) not found; acking.`
    );
    return;
  }
  if (job.requestId !== requestId) {
    console.warn(
      `[worker] payload requestId ${requestId} != job.requestId ${job.requestId}; acking.`
    );
    return;
  }
  // Idempotency: a retried/redelivered job must not reprocess or duplicate.
  if (job.status === "COMPLETED") {
    console.log(`[worker] AnalysisJob ${jobId} already completed; skipping.`);
    return;
  }
  // A previous attempt saved the report but could not mark the job COMPLETED
  // (DB blip after the pipeline finished). The paid work is done: finish the
  // bookkeeping instead of running the pipeline again.
  if (
    job.status !== "FAILED" &&
    job.request.report?.status === "COMPLETED" &&
    job.request.report.scoringVersion === SCORING_VERSION
  ) {
    try {
      await withDbRetry("mark completed (saved report)", () =>
        prisma.analysisJob.update({
          where: { id: jobId },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
            errorCode: null,
            errorMessage: null,
          },
        })
      );
      console.log(
        `[worker] AnalysisJob ${jobId} already has a saved report; marked COMPLETED without re-running.`
      );
    } catch (markError) {
      console.error(
        `[worker] could not mark AnalysisJob ${jobId} COMPLETED:`,
        markError instanceof Error ? markError.message : String(markError)
      );
    }
    return;
  }

  // Built inside the try (construction can throw on bad config) but read by
  // the catch, so a failed run's provider spend is still logged.
  let providers: ReturnType<typeof buildProviders> | null = null;
  let usageLogged = false;

  try {
    // QUEUED -> RUNNING, claimed atomically. QUEUED is the normal case; RUNNING
    // means a previous process died mid-run and pg-boss redelivered, so resume.
    // FAILED means this delivery is a stale duplicate (two retries enqueued, or
    // the stale-job sweep already gave up on it): skip it rather than run the
    // paid pipeline again. Attempts increment as retry metadata; the re-read
    // gives the retry decision below the post-increment count (first run = 1).
    const claimed = await withDbRetry("claim job", () =>
      prisma.analysisJob.updateMany({
        where: { id: jobId, status: { in: ["QUEUED", "RUNNING"] } },
        data: {
          status: "RUNNING",
          startedAt: new Date(),
          attempts: { increment: 1 },
          progress: Prisma.DbNull, // clear any stale progress from a prior attempt
        },
      })
    );
    if (claimed.count === 0) {
      console.log(
        `[worker] AnalysisJob ${jobId} is no longer QUEUED (already finished or failed); skipping duplicate delivery.`
      );
      return;
    }
    const running = await withDbRetry("read attempts", () =>
      prisma.analysisJob.findUniqueOrThrow({
        where: { id: jobId },
        select: { attempts: true },
      })
    );
    job.attempts = running.attempts;

    // Live progress (the waiting screen). The pipeline emits report-safe deltas
    // as it clears real stage boundaries; we merge them into one snapshot and
    // persist it. Best-effort throughout: a progress write must NEVER fail the
    // analysis. Writes are chained so out-of-order updates can't regress the
    // stage, and each write carries the full merged snapshot.
    let progressSnapshot: AnalysisProgress | null = null;
    let progressWrites: Promise<unknown> = Promise.resolve();
    const persistProgress = (delta: AnalysisProgress): void => {
      progressSnapshot = {
        ...delta,
        org: delta.org ?? progressSnapshot?.org,
        kol: delta.kol ?? progressSnapshot?.kol,
        audience: delta.audience ?? progressSnapshot?.audience,
      };
      const snap = progressSnapshot;
      progressWrites = progressWrites
        .then(() =>
          prisma.analysisJob.update({
            where: { id: jobId },
            data: { progress: snap as unknown as Prisma.InputJsonValue },
          })
        )
        .catch(() => {
          /* best-effort: never fail the analysis on a progress write */
        });
    };

    // Run the mock analysis pipeline. Report-building lives entirely in
    // @kol-fit/analysis; the worker only persists the validated result.
    const requestData: AnalysisRequestData = {
      orgHandle: job.request.orgHandle,
      kolHandle: job.request.kolHandle,
      websiteUrl: job.request.websiteUrl,
      docsUrl: job.request.docsUrl,
      productCategory: job.request.productCategory,
      targetUser: job.request.targetUser,
      campaignGoal: job.request.campaignGoal,
      stage: job.request.stage,
      region: job.request.region,
    };
    // Build cached Twitter provider + LLM provider (caching/usage logging live
    // worker-side; the pipeline stays pure). Caps honor ANALYSIS_* env overrides.
    providers = buildProviders();
    const { twitter, llm } = providers;
    const caps = resolveCaps();
    const { report, scores, evidence, llmModel } = await runAnalysis(
      requestData,
      { twitter, llm, caps, onProgress: persistProgress }
    );

    const asJson = (v: unknown) => v as unknown as Prisma.InputJsonValue;
    const reportFields = {
      status: "COMPLETED" as const,
      overallScore: report.overallScore.value,
      verdict: report.verdict,
      scores: asJson(scores),
      report: asJson(report),
      audienceSummary: asJson(evidence.audienceDistribution),
      confidence: { level: report.confidence },
      sampleSize: asJson({
        kolPosts: evidence.kolPostsSampled,
        kolReplies: evidence.kolRepliesSampled,
        topPostsAnalyzed: evidence.topPostsAnalyzed,
        engagedAccounts: evidence.engagedAccountsSampled,
        websiteStatus: evidence.websiteStatus,
        docsStatus: evidence.docsStatus,
      }),
      reportSchemaVersion: report.schemaVersion,
      // Which scoring algorithm produced these numbers — what instant reuse
      // filters on, so a later algorithm never serves this row.
      scoringVersion: SCORING_VERSION,
      llmModel,
      promptVersion: null,
      generatedAt: new Date(),
    };

    // Duplicate prevention: Report.requestId is unique, so upsert reuses the
    // single row on retry/double-processing instead of creating a duplicate.
    // Retried locally: the paid pipeline already ran, so a DB blip here must
    // not throw the result away (and a final failure is retryable, see
    // WorkerDbError).
    const workspaceId = job.request.workspaceId;
    const savedReport = await withDbRetry("save report", () =>
      prisma.report.upsert({
        where: { requestId },
        create: { requestId, workspaceId, ...reportFields },
        update: reportFields,
      })
    );

    // Record provider usage (best-effort; mock providers report nothing). A
    // failed run logs its partial spend from the catch below instead.
    await logProviderUsage({
      requestId,
      reportId: savedReport.id,
      workspaceId: job.request.workspaceId,
      twitter,
      llm,
    });
    usageLogged = true;

    // RUNNING -> COMPLETED. Clear any error left by a failed earlier attempt:
    // the retry path stamps errorCode/errorMessage when it re-queues, so
    // without this a recovered analysis wears its transient error forever and
    // the admin panel shows "Completed + twitter_timeout" — reading as a
    // failure when the retry system in fact worked. `attempts` stays as the
    // honest retry record.
    await withDbRetry("mark completed", () =>
      prisma.analysisJob.update({
        where: { id: jobId },
        data: {
          status: "COMPLETED",
          completedAt: new Date(),
          errorCode: null,
          errorMessage: null,
        },
      })
    );

    console.log(
      `[worker] analysis.run completed for request ${requestId} (report saved).`
    );
  } catch (error) {
    // Map to a stable, user-facing code + safe message (never raw provider/
    // exception text, keys, or PII). Log only the code + a bounded message.
    const { code, message } = classifyAnalysisError(error);
    console.error(
      `[worker] processing failed for request ${requestId} (job ${jobId}): ${code}:`,
      error instanceof Error ? error.message : String(error)
    );

    // A failed run has usually already paid for Twitter fetches and some LLM
    // calls. Log them so MAX_DAILY_SPEND_USD and the admin spend numbers see
    // real cost; otherwise a run that keeps failing late spends without limit.
    if (providers && !usageLogged) {
      await logProviderUsage({
        requestId,
        reportId: null,
        workspaceId: job.request.workspaceId,
        twitter: providers.twitter,
        llm: providers.llm,
      });
    }

    // Transient-failure retry (Unit 26). job.attempts was already incremented at
    // the QUEUED->RUNNING transition (first run = 1). The budget counts only
    // attempts since this run was queued (attemptBase is the count at a manual
    // retry), so a human retry of an exhausted job still gets fair automatic
    // retries. For a retryable code with attempts left, re-enqueue with a
    // linear backoff and leave the job QUEUED;
    // the delayed delivery re-enters processAnalysisRun (COMPLETED short-circuits
    // + upsert-by-requestId keep it idempotent). Never re-throw — that would risk
    // the whole pg-boss batch; retry is driven only by the explicit re-enqueue.
    const maxAttempts = posIntMin(process.env.ANALYSIS_MAX_ATTEMPTS, 3, 1);
    const retryDelaySeconds = posIntMin(
      process.env.ANALYSIS_RETRY_DELAY_SECONDS,
      60,
      1
    );

    const runAttempts = Math.max(1, job.attempts - attemptBase);
    if (decideRetry({ code, attempts: runAttempts, maxAttempts }).retry) {
      try {
        await withDbRetry("requeue job", () =>
          prisma.analysisJob.update({
            where: { id: jobId },
            data: { status: "QUEUED", errorCode: code, errorMessage: message },
          })
        );
        await enqueueAnalysisRun(
          { requestId, jobId, attemptBase },
          { startAfterSeconds: retryDelaySeconds * runAttempts } // linear backoff
        );
        console.warn(
          `[worker] analysis.run for request ${requestId} failed (${code}); retry ${runAttempts}/${maxAttempts} scheduled.`
        );
        return; // ack this delivery; the delayed job drives the retry
      } catch (reEnqueueError) {
        console.error(
          `[worker] failed to schedule retry for job ${jobId}; marking FAILED:`,
          reEnqueueError
        );
        // fall through to terminal FAILED
      }
    }

    try {
      // terminal (non-retryable OR attempts exhausted OR re-enqueue failed)
      await withDbRetry("mark failed", () =>
        prisma.analysisJob.update({
          where: { id: jobId },
          data: {
            status: "FAILED",
            failedAt: new Date(),
            errorCode: code,
            errorMessage: message,
          },
        })
      );
    } catch (markError) {
      console.error(
        `[worker] failed to mark job ${jobId} FAILED:`,
        markError
      );
    }
  }
}
