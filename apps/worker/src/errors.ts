import { AnalysisInputError } from "@kol-fit/analysis";
import { TwitterApiError } from "@kol-fit/twitter";
import { OpenAiError } from "@kol-fit/llm";

// Stable, user-facing analysis failure codes (Unit 21). These are persisted on
// AnalysisJob.errorCode and shown in the UI — treat them as a stable contract;
// do not rename casually.
export type AnalysisErrorCode =
  | "twitter_auth"
  | "twitter_rate_limited"
  | "twitter_not_found"
  | "twitter_timeout"
  | "twitter_unavailable"
  | "llm_auth"
  | "llm_rate_limited"
  | "llm_invalid_output"
  | "llm_timeout"
  | "llm_config"
  | "llm_unavailable"
  | "kol_not_found"
  | "kol_unanalyzable"
  | "org_unresolvable"
  | "storage_unavailable"
  | "analysis_stalled"
  | "analysis_failed";

// Fixed, safe, user-friendly copy per code. We never surface raw provider or
// exception text — only these messages reach the DB/UI, so no key/URL/PII can
// leak through an error path.
const MESSAGES: Record<AnalysisErrorCode, string> = {
  twitter_auth:
    "The X/Twitter data provider rejected our credentials. An operator needs to check the API key.",
  twitter_rate_limited:
    "The X/Twitter data provider is rate-limiting requests right now. Please try again shortly.",
  twitter_not_found:
    "We couldn't find one of the X/Twitter accounts. Double-check the brand and creator handles.",
  twitter_timeout:
    "The X/Twitter data provider took too long to respond. Please try again shortly.",
  twitter_unavailable:
    "The X/Twitter data provider is temporarily unavailable. Please try again shortly.",
  llm_auth:
    "The analysis model provider rejected our credentials. An operator needs to check the API key.",
  llm_rate_limited:
    "The analysis model is rate-limiting requests right now. Please try again shortly.",
  llm_invalid_output:
    "The analysis model returned an unexpected response. Please try again.",
  llm_timeout:
    "The analysis model took too long to respond. Please try again shortly.",
  llm_config:
    "The analysis model is not configured correctly. An operator needs to check the model settings.",
  llm_unavailable:
    "The analysis model provider is temporarily unavailable. Please try again shortly.",
  kol_not_found:
    "We couldn't find that creator on X. Check the spelling of the handle and start a new analysis.",
  kol_unanalyzable:
    "That creator has no original public posts we could read, so there's nothing to measure. The account may be private, new, or only repost others.",
  org_unresolvable:
    "We couldn't find that brand on X. Check the spelling, or add a short product description so we can work from that.",
  storage_unavailable:
    "We hit a temporary problem saving this analysis. Please try again shortly.",
  analysis_stalled:
    "The analysis stopped responding before it finished. Please try again.",
  analysis_failed: "The analysis couldn't be completed. Please try again.",
};

/** The fixed, user-safe copy for a code. */
export function analysisErrorMessage(code: AnalysisErrorCode): string {
  return MESSAGES[code];
}

const TWITTER_CODE_MAP: Record<string, AnalysisErrorCode> = {
  auth_error: "twitter_auth",
  rate_limited: "twitter_rate_limited",
  not_found: "twitter_not_found",
  timeout: "twitter_timeout",
  network_error: "twitter_unavailable",
  provider_error: "twitter_unavailable",
  invalid_response: "twitter_unavailable",
};

const LLM_CODE_MAP: Record<string, AnalysisErrorCode> = {
  auth_error: "llm_auth",
  rate_limited: "llm_rate_limited",
  invalid_response: "llm_invalid_output",
  refusal: "llm_invalid_output",
  timeout: "llm_timeout",
  config_error: "llm_config",
  network_error: "llm_unavailable",
  provider_error: "llm_unavailable",
};

// Structural fallback for cross-realm instances where `instanceof` may fail:
// a typed provider error carries a string `.code` and a matching `.name`.
function providerCode(error: unknown, name: string): string | undefined {
  if (
    error &&
    typeof error === "object" &&
    (error as { name?: unknown }).name === name &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    return (error as { code: string }).code;
  }
  return undefined;
}

/**
 * A database write in the worker failed even after local retries (report save,
 * job status update). The pipeline result is fine; only persisting it failed,
 * so this is transient and retryable, never a terminal "analysis failed".
 */
export class WorkerDbError extends Error {
  constructor(step: string, cause: unknown) {
    super(
      `DB write failed (${step}): ${cause instanceof Error ? cause.message : String(cause)}`
    );
    this.name = "WorkerDbError";
  }
}

// Handles only ever come from the validated request (HandleSchema), but the
// copy is user-facing, so keep it to handle characters regardless.
function safeHandle(handle: unknown): string | null {
  if (typeof handle !== "string") return null;
  const h = handle.replace(/[^A-Za-z0-9_]/g, "").slice(0, 15);
  return h.length > 0 ? h : null;
}

/** Handle-specific copy for "the input can't be analyzed" failures. */
function inputErrorMessage(
  code: "kol_not_found" | "kol_unanalyzable" | "org_unresolvable",
  rawHandle: unknown,
  reason: unknown
): string {
  const h = safeHandle(rawHandle);
  if (!h) return MESSAGES[code];
  switch (code) {
    case "kol_not_found":
      return `We couldn't find @${h} on X. Check the spelling of the creator's handle and start a new analysis.`;
    case "org_unresolvable":
      return `We couldn't find the brand @${h} on X. Check the spelling, or add a short product description so we can work from that.`;
    case "kol_unanalyzable":
      return reason === "only_reposts"
        ? `@${h} only reposts other accounts, so there's no original content to measure. Try a creator who posts their own work.`
        : `@${h} has no public posts we could read. The account may be private or brand new, so there's nothing to measure yet.`;
  }
}

const INPUT_CODES = new Set(["kol_not_found", "kol_unanalyzable", "org_unresolvable"]);

// Transient-failure retry classification (Unit 26). Only provider-side timeouts,
// rate limits, outages, and a failed save are worth retrying; auth/config/not_found/
// invalid_output/analysis_failed are terminal (a retry cannot fix them), as are
// the input codes (kol_not_found, kol_unanalyzable, org_unresolvable): a typo
// stays a typo. A failed DB write of a finished run (storage_unavailable) is
// transient.
export const RETRYABLE_CODES: ReadonlySet<AnalysisErrorCode> = new Set([
  "twitter_rate_limited",
  "twitter_timeout",
  "twitter_unavailable",
  "llm_rate_limited",
  "llm_timeout",
  "llm_unavailable",
  "storage_unavailable",
]);

/** True when `code` is a transient failure worth retrying. */
export function isRetryable(code: AnalysisErrorCode): boolean {
  return RETRYABLE_CODES.has(code);
}

/**
 * Pure retry decision (no IO): retry iff the code is retryable AND we have not
 * yet exhausted attempts. `attempts` is the count already spent (first run = 1).
 */
export function decideRetry(args: {
  code: AnalysisErrorCode;
  attempts: number;
  maxAttempts: number;
}): { retry: boolean } {
  return {
    retry: isRetryable(args.code) && args.attempts < args.maxAttempts,
  };
}

/**
 * Maps any thrown error from the analysis pipeline to a stable, user-facing
 * `{ code, message }`. Provider errors (TwitterApiError/OpenAiError) map by
 * their `.code`; everything else falls back to `analysis_failed`. The returned
 * message is always the fixed copy above — never the raw error text.
 */
export function classifyAnalysisError(error: unknown): {
  code: AnalysisErrorCode;
  message: string;
} {
  // Pipeline input errors (typo'd handle, private/repost-only creator,
  // unresolvable brand): handle-specific copy, never retried.
  const inputCode =
    error instanceof AnalysisInputError
      ? error.code
      : providerCode(error, "AnalysisInputError");
  if (inputCode && INPUT_CODES.has(inputCode)) {
    const code = inputCode as "kol_not_found" | "kol_unanalyzable" | "org_unresolvable";
    const e = error as { handle?: unknown; reason?: unknown };
    return { code, message: inputErrorMessage(code, e.handle, e.reason) };
  }

  if (
    error instanceof WorkerDbError ||
    (typeof error === "object" &&
      error !== null &&
      (error as { name?: unknown }).name === "WorkerDbError")
  ) {
    return { code: "storage_unavailable", message: MESSAGES.storage_unavailable };
  }

  const twCode =
    error instanceof TwitterApiError
      ? error.code
      : providerCode(error, "TwitterApiError");
  if (twCode) {
    const code = TWITTER_CODE_MAP[twCode] ?? "twitter_unavailable";
    return { code, message: MESSAGES[code] };
  }

  const llmCode =
    error instanceof OpenAiError
      ? error.code
      : providerCode(error, "OpenAiError");
  if (llmCode) {
    const code = LLM_CODE_MAP[llmCode] ?? "llm_unavailable";
    return { code, message: MESSAGES[code] };
  }

  return { code: "analysis_failed", message: MESSAGES.analysis_failed };
}
