import type {
  EngagedAccountRaw,
  Tweet,
  TwitterUser,
} from "@kol-fit/shared";
import type { TwitterProvider, UsageStats } from "@kol-fit/twitter";

import type { CacheConfig } from "./config.js";
import type { CacheEntry, CacheStore } from "./store.js";

// v2: Unit 29A enriched normalization (reply/quote text, media). Bumped so
// pre-enrichment cached payloads can't silently starve an enriched analysis.
const KEY_PREFIX = "tw:v2";
const norm = (s: string): string => s.trim().toLowerCase();

/** The provider KIND is part of the cache identity (live-calibration incident,
 *  2026-07-14): mock and live providers share handles, so kind-less keys let a
 *  mock run poison the cache for live runs. Defaults to the same env the
 *  provider factory resolves. */
function resolveKind(explicit?: string): string {
  return (explicit ?? process.env.TWITTER_PROVIDER ?? "mock").trim().toLowerCase();
}

/** Empty results are cached only this long (seconds). A provider blip or an
 *  out-of-credits moment returns [] or null, and caching that for the full
 *  TTL (30 days in prod) would make a real handle look empty for a month. A
 *  short TTL still absorbs a burst of repeat lookups for a genuinely empty
 *  list. */
export const EMPTY_RESULT_TTL_SECONDS = 600;

/** TTL to store `value` under, or null to not cache it at all. Null/undefined
 *  (profile not found, or a soft provider failure) is never cached; an empty
 *  array is cached briefly; anything else gets the normal TTL. */
export function cacheTtlFor(value: unknown, ttlSeconds: number, emptyIsSuspect = true): number | null {
  if (value === null || value === undefined) return null;
  if (emptyIsSuspect && Array.isArray(value) && value.length === 0) {
    return Math.min(ttlSeconds, EMPTY_RESULT_TTL_SECONDS);
  }
  return ttlSeconds;
}

/** Entries written before the short empty TTL existed: a null payload, or an
 *  empty array older than the short TTL. Treated as a miss so already-poisoned
 *  rows heal on the next read instead of lasting out their 30 days. */
function isUntrustedEmptyHit(hit: CacheEntry, nowMs: number, emptyIsSuspect = true): boolean {
  if (hit.payload === null || hit.payload === undefined) return true;
  return (
    emptyIsSuspect &&
    Array.isArray(hit.payload) &&
    hit.payload.length === 0 &&
    nowMs - hit.fetchedAt.getTime() > EMPTY_RESULT_TTL_SECONDS * 1000
  );
}

export interface CacheHitStats {
  hits: number;
  misses: number;
}

/**
 * Caches TwitterAPI.io reads (profiles/tweets/engagement) via an injected
 * CacheStore. Stores the NORMALIZED shared-type output (not raw payloads).
 * Miss-safe: any store error is swallowed and treated as a miss/no-op so
 * caching never fails an analysis (Invariant 8). Search is not cached.
 */
export class CachingTwitterProvider implements TwitterProvider {
  readonly cacheStats: CacheHitStats = { hits: 0, misses: 0 };
  /** key -> when its data was fetched from X (per run; feeds timelineFetchedAt). */
  private readonly fetchedAt = new Map<string, Date>();
  /** Kind-namespaced key prefix, e.g. `tw:v2:twitterapi`. */
  private readonly ns: string;

  constructor(
    private readonly inner: TwitterProvider,
    private readonly store: CacheStore,
    private readonly config: CacheConfig,
    kind?: string
  ) {
    this.ns = `${KEY_PREFIX}:${resolveKind(kind)}`;
  }

  /**
   * `emptyIsSuspect`: an empty list from THIS call usually means the provider
   * failed softly (a creator's profile or timeline is never really empty), so
   * it is cached only briefly. Per-post replies, quotes and retweeters, a
   * creator's replies and followers are often genuinely empty; for those an
   * empty list keeps the full TTL, or every re-run would pay to re-fetch them.
   */
  private async cached<T>(
    key: string,
    ttlSeconds: number,
    fetchFn: () => Promise<T>,
    emptyIsSuspect = true
  ): Promise<T> {
    if (!this.config.enabled) return fetchFn();
    try {
      const hit = await this.store.get(key);
      if (hit && !isUntrustedEmptyHit(hit, Date.now(), emptyIsSuspect)) {
        this.cacheStats.hits++;
        this.fetchedAt.set(key, hit.fetchedAt);
        return hit.payload as T;
      }
    } catch {
      /* miss-safe: treat store error as a miss */
    }
    this.cacheStats.misses++;
    const value = await fetchFn();
    this.fetchedAt.set(key, new Date());
    const ttl = cacheTtlFor(value, ttlSeconds, emptyIsSuspect);
    if (ttl === null) return value;
    try {
      await this.store.set(key, value, ttl);
    } catch {
      /* miss-safe: caching write failure must not fail the analysis */
    }
    return value;
  }

  /** When the data behind the last getUserTweets(handle, limit) call was
   *  actually fetched from X: the stored fetchedAt on a cache hit, the call
   *  time on a miss. Undefined when that call has not been made. */
  timelineFetchedAt(handle: string, limit: number): Date | undefined {
    return this.fetchedAt.get(`${this.ns}:tweets:${norm(handle)}:${limit}`);
  }

  getUserProfile(handle: string): Promise<TwitterUser | null> {
    return this.cached(
      `${this.ns}:profile:${norm(handle)}`,
      this.config.ttls.profileSeconds,
      () => this.inner.getUserProfile(handle)
    );
  }

  getUserTweets(handle: string, limit: number): Promise<Tweet[]> {
    return this.cached(
      `${this.ns}:tweets:${norm(handle)}:${limit}`,
      this.config.ttls.tweetsSeconds,
      () => this.inner.getUserTweets(handle, limit)
    );
  }

  /** Freshness probe (Unit 48): same data as getUserTweets, but keyed apart
   *  and on the SHORT probe TTL, so activity stays current while the deep
   *  timeline rides the long, cheap TTL. Falls back to the inner
   *  getUserTweets when the wrapped provider lacks the optional method. */
  getLatestTweets(handle: string, limit: number): Promise<Tweet[]> {
    return this.cached(
      `${this.ns}:probe:${norm(handle)}:${limit}`,
      this.config.ttls.probeSeconds,
      () =>
        this.inner.getLatestTweets
          ? this.inner.getLatestTweets(handle, limit)
          : this.inner.getUserTweets(handle, limit)
    );
  }

  getUserReplies(handle: string, limit: number): Promise<Tweet[]> {
    return this.cached(
      `${this.ns}:replies:${norm(handle)}:${limit}`,
      this.config.ttls.tweetsSeconds,
      () => this.inner.getUserReplies(handle, limit),
      false
    );
  }

  getTweetReplies(tweetId: string, limit: number): Promise<EngagedAccountRaw[]> {
    return this.cached(
      `${this.ns}:tweetReplies:${tweetId}:${limit}`,
      this.config.ttls.tweetsSeconds,
      () => this.inner.getTweetReplies(tweetId, limit),
      false
    );
  }

  getTweetQuotes(tweetId: string, limit: number): Promise<EngagedAccountRaw[]> {
    return this.cached(
      `${this.ns}:tweetQuotes:${tweetId}:${limit}`,
      this.config.ttls.tweetsSeconds,
      () => this.inner.getTweetQuotes(tweetId, limit),
      false
    );
  }

  getTweetRetweeters(
    tweetId: string,
    limit: number
  ): Promise<EngagedAccountRaw[]> {
    return this.cached(
      `${this.ns}:retweeters:${tweetId}:${limit}`,
      this.config.ttls.tweetsSeconds,
      () => this.inner.getTweetRetweeters(tweetId, limit),
      false
    );
  }

  getFollowers(handle: string, limit: number): Promise<TwitterUser[]> {
    return this.cached(
      `${this.ns}:followers:${norm(handle)}:${limit}`,
      this.config.ttls.tweetsSeconds,
      () => this.inner.getFollowers(handle, limit),
      false
    );
  }

  searchTweets(query: string, limit: number): Promise<Tweet[]> {
    // Query-variable and unused by the pipeline — pass through, not cached.
    return this.inner.searchTweets(query, limit);
  }

  /** Forwards the inner live provider's usage stats (if any) + cache hit/miss. */
  getUsageStats(): (UsageStats & { cache: CacheHitStats }) | undefined {
    const inner = (
      this.inner as { getUsageStats?: () => UsageStats }
    ).getUsageStats?.();
    return inner ? { ...inner, cache: { ...this.cacheStats } } : undefined;
  }
}

export function withTwitterCache(
  inner: TwitterProvider,
  store: CacheStore,
  config: CacheConfig,
  kind?: string
): CachingTwitterProvider {
  return new CachingTwitterProvider(inner, store, config, kind);
}
