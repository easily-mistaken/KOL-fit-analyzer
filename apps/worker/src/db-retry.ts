import { WorkerDbError } from "./errors.js";

// Local retry for the worker's own DB writes. A pooler hiccup lasting a few
// seconds must not turn a finished (and paid for) analysis into a failure, so
// each step is retried with a short exponential backoff before giving up. On
// final failure the error is wrapped in WorkerDbError, which the error
// taxonomy classifies as storage_unavailable (retryable), never as a terminal
// analysis_failed.

export interface DbRetryOptions {
  /** Total tries, including the first. */
  attempts: number;
  /** Delay before the 2nd try; doubles each time. */
  baseDelayMs: number;
}

export const DEFAULT_DB_RETRY: DbRetryOptions = { attempts: 5, baseDelayMs: 500 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withDbRetry<T>(
  step: string,
  fn: () => Promise<T>,
  opts: DbRetryOptions = DEFAULT_DB_RETRY
): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < Math.max(1, opts.attempts); i++) {
    if (i > 0) await sleep(opts.baseDelayMs * 2 ** (i - 1));
    try {
      return await fn();
    } catch (error) {
      lastError = error;
    }
  }
  throw new WorkerDbError(step, lastError);
}
