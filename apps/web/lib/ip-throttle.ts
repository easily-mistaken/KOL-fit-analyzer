// In-memory per-IP throttle for the public forms that have no IP column of
// their own (email capture, curated-report requests). The app runs as one
// Node process, so a Map is enough; a restart simply forgets the window, which
// is fine for an abuse brake. Keyed by the HMAC'd IP from getClientIpHash, so
// raw IPs never sit in memory.

const hits = new Map<string, number[]>();
let lastSweep = Date.now();

/**
 * Records one attempt for `key` in `bucket` and says whether it is within
 * `limit` per `windowMs`. A null key (no trusted proxy header, i.e. local dev)
 * is always allowed.
 */
export function allowIp(bucket: string, key: string | null, limit: number, windowMs: number): boolean {
  if (!key) return true;
  const now = Date.now();
  if (now - lastSweep > 10 * 60_000) {
    for (const [k, times] of hits) {
      if (times.every((t) => now - t > 24 * 3600_000)) hits.delete(k);
    }
    lastSweep = now;
  }
  const id = `${bucket}:${key}`;
  const recent = (hits.get(id) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(id, recent);
    return false;
  }
  recent.push(now);
  hits.set(id, recent);
  return true;
}
