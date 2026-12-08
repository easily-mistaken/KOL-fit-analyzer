import { prisma } from "@kol-fit/db";
import { enqueueAnalysisRun, hasLiveAnalysisRun } from "@kol-fit/queue";

import { analysisErrorMessage } from "./errors.js";

// Stale-job sweep. A run marks itself RUNNING when it starts and COMPLETED or
// FAILED when it ends, but neither end is guaranteed: the process can be killed
// mid-run (OOM on the 2 GB box, a deploy restart), or the FAILED write itself
// can hit a DB blip and be swallowed. The row then stays RUNNING forever, the
// waiting screen polls it indefinitely, and the retry route refuses it because
// only FAILED analyses can be retried.
//
// Runs take 5-7 minutes and the worker processes one at a time, so a RUNNING
// row whose startedAt is older than STALE_AFTER_MS is not being worked on. It
// is marked FAILED (analysis_stalled) so the user gets a retry button. If a
// slow run does finish after being swept, its COMPLETED write still lands and
// wins.
//
// QUEUED rows can legitimately wait behind others, but they can also lose
// their delivery: the web process dies between the insert and the enqueue,
// pg-boss expires or fails the job, or the handler could not even load the
// row during a DB blip. Nothing would ever run them and the user would poll
// forever. So a QUEUED row untouched for QUEUED_STALE_AFTER_MS is checked
// against pg-boss, and re-enqueued only when pg-boss holds no pending or
// active job for it (a job still waiting its turn is left alone).

const STALE_AFTER_MS = 30 * 60_000;
const QUEUED_STALE_AFTER_MS = 60 * 60_000;
const QUEUED_SWEEP_BATCH = 20;
const SWEEP_INTERVAL_MS = 5 * 60_000;
/** QUEUED rows older than this are failed, never re-enqueued. */
const QUEUED_REQUEUE_MAX_AGE_MS = 24 * 3600_000;

export interface RequeueDeps {
  hasLive: (jobId: string) => Promise<boolean>;
  enqueue: typeof enqueueAnalysisRun;
}

/**
 * Re-enqueues QUEUED jobs that have sat untouched for over an hour and have no
 * live pg-boss job. The re-enqueue carries attemptBase = current attempts, so
 * the recovered run gets a fair automatic retry budget. Writing pgBossJobId
 * bumps updatedAt, so a job is re-enqueued at most once per hour. Returns the
 * number re-enqueued.
 */
export async function requeueStaleQueuedJobs(
  now = new Date(),
  deps: RequeueDeps = { hasLive: hasLiveAnalysisRun, enqueue: enqueueAnalysisRun }
): Promise<number> {
  // Older than a day: nobody is waiting on that run any more, so it is failed
  // (with a retry button) instead of being silently re-run as a paid analysis.
  const tooOld = new Date(now.getTime() - QUEUED_REQUEUE_MAX_AGE_MS);
  await prisma.analysisJob.updateMany({
    where: { status: "QUEUED", updatedAt: { lt: tooOld } },
    data: {
      status: "FAILED",
      failedAt: now,
      errorCode: "analysis_stalled",
      errorMessage: analysisErrorMessage("analysis_stalled"),
    },
  });
  const stale = await prisma.analysisJob.findMany({
    where: {
      status: "QUEUED",
      updatedAt: { lt: new Date(now.getTime() - QUEUED_STALE_AFTER_MS), gte: tooOld },
    },
    select: { id: true, requestId: true, attempts: true },
    orderBy: { updatedAt: "asc" },
    take: QUEUED_SWEEP_BATCH,
  });
  let requeued = 0;
  for (const job of stale) {
    if (await deps.hasLive(job.id)) continue;
    const pgBossJobId = await deps.enqueue({
      requestId: job.requestId,
      jobId: job.id,
      attemptBase: job.attempts,
    });
    await prisma.analysisJob.update({
      where: { id: job.id },
      data: { pgBossJobId },
    });
    requeued++;
  }
  return requeued;
}

/** Marks RUNNING jobs that started too long ago as FAILED. Returns the count. */
export async function failStaleRunningJobs(now = new Date()): Promise<number> {
  const { count } = await prisma.analysisJob.updateMany({
    where: {
      status: "RUNNING",
      startedAt: { lt: new Date(now.getTime() - STALE_AFTER_MS) },
    },
    data: {
      status: "FAILED",
      failedAt: now,
      errorCode: "analysis_stalled",
      errorMessage: analysisErrorMessage("analysis_stalled"),
    },
  });
  return count;
}

/** Sweeps once at boot (catches runs a crash or restart orphaned), then periodically. */
export function startStaleJobSweep(): void {
  let sweeping = false;
  const sweep = async (): Promise<void> => {
    if (sweeping) return;
    sweeping = true;
    try {
      const count = await failStaleRunningJobs();
      if (count > 0) {
        console.warn(
          `[worker] marked ${count} stalled RUNNING job(s) FAILED (analysis_stalled)`
        );
      }
      const requeued = await requeueStaleQueuedJobs();
      if (requeued > 0) {
        console.warn(
          `[worker] re-enqueued ${requeued} QUEUED job(s) that had lost their delivery`
        );
      }
    } catch (error) {
      // A DB blip here is harmless: the next sweep retries.
      console.error("[worker] stale-job sweep failed:", error);
    } finally {
      sweeping = false;
    }
  };
  void sweep();
  setInterval(() => void sweep(), SWEEP_INTERVAL_MS).unref();
}
