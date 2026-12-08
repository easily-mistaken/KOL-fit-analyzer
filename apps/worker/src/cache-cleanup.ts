import { prisma } from "@kol-fit/db";

// ProviderCache eviction. The cache store only deletes an expired row lazily,
// when that exact key is read again, so rows for handles nobody re-analyses
// stay forever (prod had 4,216 expired of 4,284). This deletes expired rows on
// worker boot and every CLEANUP_INTERVAL_MS, in small batches so no single
// statement holds locks or runs long. Best-effort: a failure just waits for the
// next run.

const CLEANUP_INTERVAL_MS = 6 * 60 * 60_000;
export const CACHE_CLEANUP_BATCH = 1000;
// Bounds one run (200k rows); anything left goes in the next run.
const MAX_BATCHES_PER_RUN = 200;

/** Deletes ProviderCache rows with expiresAt <= now, in batches. Returns the
 *  number deleted. The outer expiresAt check re-applies to a row refreshed
 *  between the inner SELECT and the DELETE, so a just-renewed entry survives. */
export async function deleteExpiredCacheRows(
  now = new Date(),
  batchSize = CACHE_CLEANUP_BATCH
): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES_PER_RUN; i++) {
    const deleted = await prisma.$executeRaw`
      DELETE FROM "ProviderCache"
      WHERE "expiresAt" <= ${now}
        AND "key" IN (
          SELECT "key" FROM "ProviderCache"
          WHERE "expiresAt" <= ${now}
          LIMIT ${batchSize}
        )`;
    total += deleted;
    if (deleted < batchSize) break;
  }
  return total;
}

/** Runs once at boot, then every 6 hours. Never stacks runs. */
export function startCacheCleanup(): void {
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const deleted = await deleteExpiredCacheRows();
      if (deleted > 0) {
        console.log(`[worker] cache cleanup: deleted ${deleted} expired ProviderCache row(s)`);
      }
    } catch (error) {
      console.error(
        "[worker] cache cleanup failed:",
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(() => void run(), CLEANUP_INTERVAL_MS).unref();
}
