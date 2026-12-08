// Typed "the input can't be analyzed" failures raised by the pipeline. These
// are about the handles the user typed (a typo, a private account, a creator
// who only reposts), not about a provider outage, so the worker must NOT retry
// them and must show copy that tells the user what to fix.

export type AnalysisInputErrorCode =
  /** The creator's handle doesn't resolve to an X account. */
  | "kol_not_found"
  /** The creator exists but has nothing we can measure. */
  | "kol_unanalyzable"
  /** The brand can't be resolved and no manual brief was given. */
  | "org_unresolvable";

export type AnalysisInputErrorReason =
  | "not_found"
  | "no_posts"
  | "only_reposts";

export class AnalysisInputError extends Error {
  readonly code: AnalysisInputErrorCode;
  /** The handle the failure is about, as the user typed it (normalized). */
  readonly handle: string;
  readonly reason: AnalysisInputErrorReason;

  constructor(
    code: AnalysisInputErrorCode,
    handle: string,
    reason: AnalysisInputErrorReason,
    message: string
  ) {
    super(message);
    this.name = "AnalysisInputError";
    this.code = code;
    this.handle = handle;
    this.reason = reason;
  }
}
