// The server-only key behind IP hashes and admin session signatures.
//
// Production must set APP_SECRET (it is set on the VPS: 64 hex chars). A
// missing key used to fall back silently to a constant that is in git, which
// made stored IP hashes reversible and left admin cookies keyed by the password
// alone. Now production refuses to run those code paths without it; local dev
// keeps a fixed key so nothing else has to be configured.
export function appSecret(): string {
  const secret = process.env.APP_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("APP_SECRET is not set. It is required in production (IP hashing, admin sessions).");
  }
  return "overlapx-dev-only-secret";
}
