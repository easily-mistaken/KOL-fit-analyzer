// Analysis failure codes that are about the INPUT (the handles the user typed),
// not about a provider or system hiccup. Retrying the same analysis can't fix
// them, so the worker never auto-retries them, the retry route refuses them,
// and the failed screen points the user at starting a new analysis instead.
// The codes themselves are produced by the worker (apps/worker/src/errors.ts).
//
// twitter_not_found is deliberately NOT here: it is the generic provider 404,
// which can also come from a post deleted mid-run, so a retry may succeed.
export const INPUT_ERROR_CODES = [
  "kol_not_found",
  "kol_unanalyzable",
  "org_unresolvable",
] as const;

export type InputErrorCode = (typeof INPUT_ERROR_CODES)[number];

/** True when a persisted AnalysisJob.errorCode means "fix the input". */
export function isInputErrorCode(code: string | null | undefined): boolean {
  return (
    typeof code === "string" &&
    (INPUT_ERROR_CODES as readonly string[]).includes(code)
  );
}
