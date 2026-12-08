// Regression for the Creator Fit reliability + cost review (2026-12-08):
//
//   1. CACHE POISONING: a null profile is never cached; an empty list is cached
//      only briefly; legacy null / stale-empty rows read as a miss.
//   2. PAGINATION: every paginated read has a page budget derived from its
//      limit, so a filtered read (getUserReplies) can't page to the 200 guard.
//   3. ERRORS: a typo'd / empty / repost-only creator and an unresolvable brand
//      raise typed, NON-retryable errors with clear handle-specific copy; a
//      provider "user not found" soft error is not_found, not an outage; a
//      failed DB save is retryable (storage_unavailable).
//   4. ACTIVITY: when the freshness probe fails and the timeline is an old
//      cached copy, the activity factor is skipped (and the evidence says so)
//      instead of penalising with stale data.
//   5. QUEUE: analysis.run jobs are sent with a 2h expiry, and the payload
//      carries attemptBase for a fair retry budget after a manual retry.
//
// The DB-bound parts (advisory lock on create, QUEUED sweep, cache eviction
// SQL) are exercised against a throwaway Postgres separately; this check is
// offline. Run after `pnpm build`:
//   node scripts/checks/reliability-guards.regression.cjs
// No network, no keys, no DB.

const cache = require("../../packages/cache/dist/index.js");
const tw = require("../../packages/twitter/dist/index.js");
const endpoints = require("../../packages/twitter/dist/twitterapi/endpoints.js");
const { runAnalysis, AnalysisInputError } = require("../../packages/analysis/dist/index.js");
const llmPkg = require("../../packages/llm/dist/index.js");
const shared = require("../../packages/shared/dist/index.js");
const queue = require("../../packages/queue/dist/index.js");
const {
  classifyAnalysisError,
  isRetryable,
  WorkerDbError,
} = require("../../apps/worker/dist/errors.js");

let pass = 0, fail = 0;
const ck = (n, c) => { console.log((c ? "OK   " : "FAIL ") + n); c ? pass++ : fail++; };

const jsonResp = (body) => ({ ok: true, status: 200, json: async () => body });

(async () => {
  // --- 1. cache poisoning ----------------------------------------------------
  {
    const sets = [];
    const inner = new cache.InMemoryCacheStore();
    const store = { get: (k) => inner.get(k), set: (k, p, t) => { sets.push({ k, p, t }); return inner.set(k, p, t); } };
    const cfg = { enabled: true, ttls: { profileSeconds: 86400, tweetsSeconds: 2592000, probeSeconds: 21600 } };
    let profileCalls = 0, tweetCalls = 0;
    let tweets = [];
    const fake = {
      getUserProfile: async () => { profileCalls++; return null; },
      getUserTweets: async () => { tweetCalls++; return tweets; },
      getUserReplies: async () => [{ id: "r1", text: "reply" }],
    };
    const p = cache.withTwitterCache(fake, store, cfg, "twitterapi");

    await p.getUserProfile("typo");
    await p.getUserProfile("typo");
    ck("null profile is never written to the cache", !sets.some((s) => s.k.includes(":profile:")));
    ck("null profile re-fetches on the next call (not served from cache)", profileCalls === 2);

    await p.getUserTweets("blip", 100);
    const emptySet = sets.find((s) => s.k.includes(":tweets:blip:"));
    ck(`empty list cached with the short TTL (${emptySet && emptySet.t}s <= ${cache.EMPTY_RESULT_TTL_SECONDS}s)`, Boolean(emptySet) && emptySet.t === cache.EMPTY_RESULT_TTL_SECONDS);
    await p.getUserReplies("ok", 50);
    const fullSet = sets.find((s) => s.k.includes(":replies:ok:"));
    ck("non-empty list keeps the normal (30 day) TTL", Boolean(fullSet) && fullSet.t === 2592000);

    ck("cacheTtlFor: null -> not cached", cache.cacheTtlFor(null, 100) === null);
    ck("cacheTtlFor: [] -> min(ttl, short)", cache.cacheTtlFor([], 2592000) === 600 && cache.cacheTtlFor([], 60) === 60);
    ck("cacheTtlFor: data -> ttl", cache.cacheTtlFor([1], 2592000) === 2592000 && cache.cacheTtlFor({ a: 1 }, 5) === 5);
    ck("cacheTtlFor: [] on a list that is often genuinely empty keeps the full ttl", cache.cacheTtlFor([], 2592000, false) === 2592000 && cache.cacheTtlFor(null, 100, false) === null);

    // Legacy poisoned rows (written before this fix) heal on read.
    const legacy = {
      get: async (k) =>
        k.includes(":profile:") ? { payload: null, fetchedAt: new Date() }
        : k.includes(":tweets:") ? { payload: [], fetchedAt: new Date(Date.now() - 5 * 86400e3) }
        : { payload: [], fetchedAt: new Date() },
      set: async () => {},
    };
    profileCalls = 0; tweetCalls = 0; tweets = [{ id: "t1", text: "hi" }];
    const healed = cache.withTwitterCache(fake, legacy, cfg, "twitterapi");
    await healed.getUserProfile("x");
    const got = await healed.getUserTweets("x", 100);
    ck("legacy cached null profile reads as a miss", profileCalls === 1);
    ck("legacy 5-day-old cached [] reads as a miss (refetched)", tweetCalls === 1 && got.length === 1);
    let replyCalls = 0;
    const freshEmpty = cache.withTwitterCache({ ...fake, getUserReplies: async () => { replyCalls++; return []; } }, legacy, cfg, "twitterapi");
    await freshEmpty.getUserReplies("x", 50);
    ck("a fresh (under 10 min) cached [] is still served", replyCalls === 0);

    // timelineFetchedAt reports the original fetch time of a cache hit.
    const old = new Date(Date.now() - 30 * 86400e3);
    const hitStore = { get: async () => ({ payload: [{ id: "t" }], fetchedAt: old }), set: async () => {} };
    const hp = cache.withTwitterCache(fake, hitStore, cfg, "twitterapi");
    ck("timelineFetchedAt undefined before the call", hp.timelineFetchedAt("x", 100) === undefined);
    await hp.getUserTweets("x", 100);
    ck("timelineFetchedAt = stored fetchedAt on a hit", hp.timelineFetchedAt("x", 100).getTime() === old.getTime());
  }

  // --- 2. pagination budget --------------------------------------------------
  {
    ck(`pagesForLimit(50) = 9 (got ${endpoints.pagesForLimit(50)})`, endpoints.pagesForLimit(50) === 9);
    ck(`pagesForLimit(100) = 15 (got ${endpoints.pagesForLimit(100)})`, endpoints.pagesForLimit(100) === 15);
    ck(`pagesForLimit(5) = floor of 3 (got ${endpoints.pagesForLimit(5)})`, endpoints.pagesForLimit(5) === 3);
    ck("pagesForLimit(0) = 0", endpoints.pagesForLimit(0) === 0);
    ck("pagesForLimit never exceeds the hard guard", endpoints.pagesForLimit(100000) === endpoints.DEFAULT_MAX_PAGES);

    // A creator who never replies: every page is 20 original posts, forever.
    let pages = 0, n = 0;
    const neverReplies = async () => {
      pages++;
      const tweets = Array.from({ length: 20 }, () => ({ id: `t${n++}`, text: "original", isReply: false, author: { userName: "c" } }));
      return jsonResp({ status: "success", tweets, has_next_page: true, next_cursor: `c${pages}` });
    };
    const live = tw.createTwitterApiProvider({ apiKey: "k", baseUrl: "http://x", fetchImpl: neverReplies });
    const replies = await live.getUserReplies("rarelyreplies", 50);
    ck(`getUserReplies(50) for a non-replier stops at ${pages} pages (<= 9, was up to 200)`, replies.length === 0 && pages <= 9);

    pages = 0;
    const live2 = tw.createTwitterApiProvider({ apiKey: "k", baseUrl: "http://x", fetchImpl: async () => { pages++; return jsonResp({ status: "success", tweets: [{ id: `x${pages}`, text: "reply", isReply: true }], has_next_page: true, next_cursor: `c${pages}` }); } });
    await live2.getUserTweets("allreplies", 100);
    ck(`getUserTweets(100) is bounded too (${pages} pages <= 15)`, pages <= 15);

    // "User not found" soft error -> not_found, not a provider outage.
    const missing = tw.createTwitterApiProvider({ apiKey: "k", baseUrl: "http://x", fetchImpl: async () => jsonResp({ status: "error", msg: "User not found" }) });
    let e1 = null;
    try { await missing.getUserTweets("typo", 100); } catch (e) { e1 = e; }
    ck("status:error 'User not found' -> TwitterApiError not_found", e1 && e1.name === "TwitterApiError" && e1.code === "not_found");
    const outage = tw.createTwitterApiProvider({ apiKey: "k", baseUrl: "http://x", fetchImpl: async () => jsonResp({ status: "error", msg: "Internal error" }) });
    let e2 = null;
    try { await outage.getUserTweets("x", 100); } catch (e) { e2 = e; }
    ck("other status:error stays provider_error", e2 && e2.code === "provider_error");
  }

  // --- 3. typed input errors through the pipeline + worker taxonomy ----------
  const NOW = () => new Date("2026-12-08T00:00:00.000Z");
  const day = (k) => new Date(NOW().getTime() - k * 86400e3).toUTCString();
  const originals = Array.from({ length: 6 }, (_, i) => ({
    id: `o${i}`, text: `post ${i}`, createdAt: day(i + 40), likeCount: 5, retweetCount: 1, replyCount: 1, quoteCount: 0, lang: "en",
  }));
  const mock = tw.createMockTwitterProvider();
  const base = {
    getUserProfile: (h) => mock.getUserProfile(h),
    getUserTweets: async () => originals,
    getLatestTweets: async () => originals,
    getUserReplies: async () => [],
    getTweetReplies: (id, k) => mock.getTweetReplies(id, k),
    getTweetQuotes: (id, k) => mock.getTweetQuotes(id, k),
    getTweetRetweeters: (id, k) => mock.getTweetRetweeters(id, k),
    getFollowers: (h, k) => mock.getFollowers(h, k),
    searchTweets: (q, k) => mock.searchTweets(q, k),
  };
  const llm = llmPkg.createMockLlmProvider();
  const req = { orgHandle: "acmeprotocol", kolHandle: "cryptowhale", websiteUrl: null, docsUrl: null, productCategory: null, targetUser: null, campaignGoal: null, stage: null, region: null };
  const run = async (twitter, r = req) => {
    try { await runAnalysis(r, { twitter, llm, now: NOW }); return null; } catch (e) { return e; }
  };
  const nullFor = (handle) => (h) => (h === handle ? Promise.resolve(null) : mock.getUserProfile(h));
  const notFound = () => Promise.reject(new tw.TwitterApiError("not_found", "TwitterAPI.io error: User not found"));
  const zeroPosts = (handle) => async (h) => {
    const p = await mock.getUserProfile(h);
    return h === handle && p ? { ...p, tweetCount: 0 } : p;
  };

  {
    const cases = [
      ["typo'd creator: no profile, timeline says not found", { ...base, getUserProfile: nullFor("cryptowhale"), getUserTweets: notFound }, "kol_not_found", /We couldn't find @cryptowhale on X\. Check the spelling/],
      ["creator exists with zero posts (new account)", { ...base, getUserProfile: zeroPosts("cryptowhale"), getUserTweets: async () => [] }, "kol_unanalyzable", /@cryptowhale has no public posts/],
      ["creator only reposts", { ...base, getUserTweets: async () => [{ id: "rt", text: "RT @x: hi", isRetweet: true }] }, "kol_unanalyzable", /@cryptowhale only reposts/],
      ["brand not found, no brief", { ...base, getUserProfile: nullFor("acmeprotocol") }, "org_unresolvable", /We couldn't find the brand @acmeprotocol on X/],
    ];
    for (const [name, twitter, code, copy] of cases) {
      const err = await run(twitter);
      const c = classifyAnalysisError(err);
      ck(`${name} -> ${code} (got ${c.code})`, err instanceof AnalysisInputError && c.code === code);
      ck(`${name}: clear copy (${JSON.stringify(c.message)})`, copy.test(c.message));
      ck(`${name}: not retried, retry route refuses`, !isRetryable(c.code) && shared.isInputErrorCode(c.code));
      ck(`${name}: copy has no dashes`, !/[\u2013\u2014]/.test(c.message));
    }
    // Both profiles empty + empty timeline = provider soft failure, retryable.
    const soft = await run({ ...base, getUserProfile: async () => null, getUserTweets: async () => [] });
    const sc = classifyAnalysisError(soft);
    ck(`both profiles + timeline empty -> retryable outage (got ${sc.code})`, sc.code === "twitter_unavailable" && isRetryable(sc.code));
    // Only an explicit not-found is "check the spelling": a null creator profile
    // with an empty (successful) timeline is what a soft outage looks like,
    // even when the brand profile came back (e.g. from cache).
    const softKol = await run({ ...base, getUserProfile: nullFor("cryptowhale"), getUserTweets: async () => [] });
    const skc = classifyAnalysisError(softKol);
    ck(`no creator profile + empty timeline -> retryable outage (got ${skc.code})`, skc.code === "twitter_unavailable" && isRetryable(skc.code));
    // A profile that lists posts but an empty timeline is the provider failing.
    const listed = await run({
      ...base,
      getUserProfile: async (h) => { const p = await mock.getUserProfile(h); return p ? { ...p, tweetCount: 500 } : p; },
      getUserTweets: async () => [],
    });
    const lc = classifyAnalysisError(listed);
    ck(`profile lists posts + empty timeline -> retryable outage (got ${lc.code})`, lc.code === "twitter_unavailable" && isRetryable(lc.code));
    // A real outage on the timeline is still an outage, even with no profile.
    const timeout = await run({ ...base, getUserProfile: nullFor("cryptowhale"), getUserTweets: () => Promise.reject(new tw.TwitterApiError("timeout", "t")) });
    ck("timeline timeout stays twitter_timeout (retryable)", classifyAnalysisError(timeout).code === "twitter_timeout");
    // With a manual brief, an unknown brand is fine.
    const briefed = await run({ ...base, getUserProfile: nullFor("acmeprotocol") }, { ...req, productCategory: "DeFi", targetUser: "traders" });
    ck("unknown brand WITH a brief still runs", briefed === null);
    // Structural (cross-realm) input error still classifies.
    const structural = { name: "AnalysisInputError", code: "kol_not_found", handle: "some_one", reason: "not_found", message: "x" };
    ck("structural AnalysisInputError classifies", classifyAnalysisError(structural).message.includes("@some_one"));
    ck("handle is sanitised in copy", !classifyAnalysisError({ ...structural, handle: "<b>x</b>" }).message.includes("<"));
    // DB write failure after the pipeline: retryable, not analysis_failed.
    const db = classifyAnalysisError(new WorkerDbError("save report", new Error("connection reset")));
    ck(`WorkerDbError -> storage_unavailable, retryable (got ${db.code})`, db.code === "storage_unavailable" && isRetryable(db.code));
    ck("storage copy never echoes the raw DB error", !db.message.includes("connection reset"));
  }

  // --- 4. activity from a stale cached timeline -------------------------------
  {
    const failedProbe = () => Promise.reject(new tw.TwitterApiError("timeout", "t"));
    const staleAt = new Date(NOW().getTime() - 30 * 86400e3);
    const stale = await runAnalysis(req, { twitter: { ...base, getLatestTweets: failedProbe, timelineFetchedAt: () => staleAt }, llm, now: NOW });
    const staleNote = stale.report.evidence.notes.find((x) => x.startsWith("Timeline:"));
    const activityReason = (res) => res.scores.overall.reasons.find((r) => /^(Active|Low activity):/.test(r));
    ck("probe failed + 30-day-old cached timeline -> activity not scored", !activityReason(stale) && /Activity not scored/.test(staleNote));
    ck("evidence note gives the timeline age (30 days)", /30 day\(s\) old/.test(staleNote));
    const fresh = await runAnalysis(req, { twitter: { ...base, getLatestTweets: failedProbe, timelineFetchedAt: () => NOW() }, llm, now: NOW });
    const freshNote = fresh.report.evidence.notes.find((x) => x.startsWith("Timeline:"));
    ck("probe failed + FRESH timeline -> activity still read from it", /Last original post 40 day/.test(freshNote));
    ck(`fresh timeline 40 days quiet DOES carry the penalty (${activityReason(fresh)})`, /^Low activity: last original post 40 days/.test(activityReason(fresh) || ""));
    const probeOk = await runAnalysis(req, { twitter: { ...base, timelineFetchedAt: () => staleAt }, llm, now: NOW });
    ck("probe OK -> activity read from the probe regardless of timeline age", /Last original post 40 day/.test(probeOk.report.evidence.notes.find((x) => x.startsWith("Timeline:"))));
    ck(`staleness skip removes the penalty (stale ${stale.scores.overall.value} > fresh ${fresh.scores.overall.value})`, stale.scores.overall.value > fresh.scores.overall.value);
  }

  // --- 5. queue send options + payload ----------------------------------------
  {
    const o = queue.analysisRunSendOptions();
    ck(`analysis.run expires after 2h, not pg-boss's 15 min (got ${o.expireInSeconds}s)`, o.expireInSeconds === 7200 && o.startAfter === undefined);
    const d = queue.analysisRunSendOptions(90.7);
    ck("delayed send keeps the 2h expiry and truncates startAfter", d.expireInSeconds === 7200 && d.startAfter === 90);
    ck("expiry stays under pg-boss's 24h maximum", queue.ANALYSIS_RUN_EXPIRE_SECONDS < 24 * 3600);
    const okP = queue.AnalysisRunPayloadSchema.safeParse({ requestId: "r", jobId: "j", attemptBase: 3 });
    const oldP = queue.AnalysisRunPayloadSchema.safeParse({ requestId: "r", jobId: "j" });
    ck("payload accepts attemptBase and stays compatible without it", okP.success && oldP.success && oldP.data.attemptBase === undefined);
  }

  console.log(`\nRELIABILITY GUARDS REGRESSION: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
