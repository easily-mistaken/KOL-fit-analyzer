import { getBoss } from "./boss.js";
import { QUEUE_NAMES } from "./constants.js";
import {
  AnalysisRunPayloadSchema,
  type AnalysisRunPayload,
} from "./payloads.js";

/**
 * How long a delivered job may stay active before pg-boss expires it (and
 * redelivers or fails it). The pg-boss default is 15 minutes, but the worker
 * runs analyses one at a time through an in-process chain, so a job can sit
 * behind others (and a slow run can take a while) well past 15 minutes.
 * Expiring it then would redeliver a job that is still waiting its turn.
 * Two hours comfortably covers a queue backlog; pg-boss caps this below 24h.
 */
export const ANALYSIS_RUN_EXPIRE_SECONDS = 2 * 60 * 60;

/** pg-boss send options for an analysis.run job. Pure (exported for checks). */
export function analysisRunSendOptions(startAfterSeconds?: number): {
  expireInSeconds: number;
  startAfter?: number;
} {
  const delayed =
    typeof startAfterSeconds === "number" &&
    Number.isFinite(startAfterSeconds) &&
    startAfterSeconds > 0;
  return delayed
    ? {
        expireInSeconds: ANALYSIS_RUN_EXPIRE_SECONDS,
        startAfter: Math.trunc(startAfterSeconds),
      }
    : { expireInSeconds: ANALYSIS_RUN_EXPIRE_SECONDS };
}

/**
 * Enqueues an `analysis.run` job. Returns the pg-boss job id.
 * Throws if the queue is unreachable or pg-boss does not return a job id.
 *
 * `opts.startAfterSeconds` (Unit 26) delays delivery for the retry backoff. Web
 * callers pass no opts; only a positive finite value maps to pg-boss's
 * `startAfter` (seconds, truncated). Every send carries the long expiry above.
 */
export async function enqueueAnalysisRun(
  payload: AnalysisRunPayload,
  opts?: { startAfterSeconds?: number }
): Promise<string> {
  const data = AnalysisRunPayloadSchema.parse(payload);
  const boss = await getBoss();
  const id = await boss.send(
    QUEUE_NAMES.ANALYSIS_RUN,
    data,
    analysisRunSendOptions(opts?.startAfterSeconds)
  );
  if (!id) {
    throw new Error("pg-boss returned no job id for analysis.run");
  }
  return id;
}

/**
 * True when pg-boss still holds a pending or in-flight `analysis.run` job for
 * this AnalysisJob id (created, retry or active). The stale-QUEUED sweep uses
 * it so it only re-enqueues jobs whose delivery was actually lost.
 */
export async function hasLiveAnalysisRun(jobId: string): Promise<boolean> {
  const boss = await getBoss();
  const jobs = await boss.findJobs(QUEUE_NAMES.ANALYSIS_RUN, {
    data: { jobId },
  });
  return jobs.some(
    (j) => j.state === "created" || j.state === "retry" || j.state === "active"
  );
}
