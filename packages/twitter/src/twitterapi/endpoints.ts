// Single source of truth for TwitterAPI.io base URL and paths (all confirmed
// against docs.twitterapi.io). Base URL is overridable for tests/staging.
export const DEFAULT_BASE_URL = "https://api.twitterapi.io";

export function resolveBaseUrl(override?: string): string {
  // Treat an empty/whitespace override or env var as "unset" and fall back to
  // the default — `??` would keep an empty string, yielding a relative URL.
  const base =
    override?.trim() ||
    process.env.TWITTERAPI_IO_BASE_URL?.trim() ||
    DEFAULT_BASE_URL;
  return base.replace(/\/+$/, "");
}

export const PATHS = {
  userInfo: "/twitter/user/info",
  userLastTweets: "/twitter/user/last_tweets",
  userFollowers: "/twitter/user/followers",
  tweetReplies: "/twitter/tweet/replies/v2",
  tweetQuotes: "/twitter/tweet/quotes",
  tweetRetweeters: "/twitter/tweet/retweeters",
  advancedSearch: "/twitter/tweet/advanced_search",
} as const;

export const DEFAULT_TIMEOUT_MS = 15000;

export function resolveTimeoutMs(override?: number): number {
  if (typeof override === "number" && override > 0) return override;
  const fromEnv = Number(process.env.TWITTERAPI_IO_TIMEOUT_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_TIMEOUT_MS;
}

// Guard against infinite pagination on stale/looping cursors.
export const DEFAULT_MAX_PAGES = 200;

// Per-call page budget derived from the requested limit. Every page is a paid
// request, and some reads filter client-side (getUserReplies keeps only replies
// from the mixed timeline), so a creator who rarely replies would otherwise
// page all the way to DEFAULT_MAX_PAGES (~200 paid pages) chasing 50 replies.
// Budget = 3x the pages the limit needs at a typical page size, never below a
// small floor and never above the hard guard.
export const TYPICAL_PAGE_SIZE = 20;
export const PAGE_BUDGET_MULTIPLIER = 3;
export const MIN_PAGE_BUDGET = 3;

export function pagesForLimit(
  limit: number,
  hardMax: number = DEFAULT_MAX_PAGES
): number {
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  const derived = Math.max(
    MIN_PAGE_BUDGET,
    Math.ceil(limit / TYPICAL_PAGE_SIZE) * PAGE_BUDGET_MULTIPLIER
  );
  return Math.min(hardMax, derived);
}
