import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// ============================================================================
// Repo-root .env loading (build-time correctness for NEXT_PUBLIC_*).
//
// The monorepo keeps one .env at the repo root. Next only reads .env from its
// own project directory (apps/web), which locally works via a gitignored
// apps/web/.env -> ../../.env symlink. That symlink is not in git, so on a
// fresh checkout (the production VPS) `next build` sees no .env at all: every
// NEXT_PUBLIC_* is inlined into the client bundle as `undefined`, while the
// server keeps reading real values from the process environment. That split is
// invisible — the server renders the signed-out UI correctly and only the
// browser half is broken.
//
// Loading the root .env here, before Next resolves this config, makes the build
// independent of that symlink. Real process env always wins, so systemd's
// EnvironmentFile and one-off shell overrides keep their precedence.
// ============================================================================

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const rootEnvPath = resolve(repoRoot, ".env");

/** Strip one layer of matching surrounding quotes, if present. */
function unquote(value) {
  const quoted = /^(['"])([\s\S]*)\1$/.exec(value);
  return quoted ? quoted[2] : value;
}

/**
 * Minimal KEY=VALUE reader — deliberately not a full dotenv: it does not strip
 * trailing `#` comments (secrets legitimately contain `#`) and skips anything
 * that isn't a plain assignment, including full-line comments.
 */
function loadRootEnv() {
  let raw;
  try {
    raw = readFileSync(rootEnvPath, "utf8");
  } catch {
    return; // No root .env (CI, or env injected directly) — nothing to do.
  }
  for (const line of raw.split("\n")) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, value] = match;
    if (process.env[key] !== undefined) continue; // real env wins
    process.env[key] = unquote(value.trim());
  }
}

loadRootEnv();

// The client bundle's auth mode is frozen at build time, so a missing
// NEXT_PUBLIC_SUPABASE_* pair silently ships an anonymous-only site. Say so in
// the build log rather than letting a user discover it on click.
if (
  !process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
  !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
) {
  console.warn(
    "[next.config] NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY " +
      "are not set at build time — this build ships with Google sign-in disabled."
  );
}

/**
 * Unit 54: the Creator Fit tool moved from the site root to /creator-fit when
 * the root became the OverlapX agency. Every old tool URL redirects
 * permanently (308; query strings carry over) so shared /r/<token> links,
 * bookmarked reports and report-email links keep working. The root "/" itself
 * is NOT redirected: it is the agency home now.
 */
const MOVED_TOOL_PATHS = ["analyses", "r", "login", "upgrade", "detailed"];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Pin the monorepo root. Next infers it by walking up for a lockfile, but
  // 16.4 stops that walk at $HOME, and on the VPS the app user's home IS the
  // repo root (/srv/overlapx). It then settles on apps/web, cannot see the
  // hoisted node_modules, and fails with "Could not find the Next.js package".
  turbopack: { root: repoRoot },
  // Deploys build into a side directory (NEXT_DIST_DIR=.next-new, see
  // scripts/deploy.sh) and swap it in only once it succeeded, so the live
  // server never runs on a half-written build. The running server always uses
  // ".next".
  distDir: process.env.NEXT_DIST_DIR || ".next",
  outputFileTracingRoot: repoRoot,
  // Ship the (small, ~16 KB compressed) stylesheet inside the HTML instead of
  // as a separate request. On a phone that request blocked the first paint by
  // ~0.6 s; inlined, the page can paint from the HTML alone.
  experimental: { inlineCss: true },
  // No "X-Powered-By: Next.js" banner on every response.
  poweredByHeader: false,
  // Baseline security headers on every response. Framing is limited to our
  // own origin (clickjacking on /admin approve/decline and sign-in); HSTS
  // without includeSubDomains, so no other subdomain is forced onto HTTPS.
  // Report share links carry their token in the URL, so those pages send no
  // Referer at all.
  async headers() {
    const base = [
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Strict-Transport-Security", value: "max-age=31536000" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
    ];
    return [
      { source: "/:path*", headers: base },
      { source: "/creator-fit/r/:token*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    ];
  },
  async redirects() {
    return [
      // Browsers and crawlers still ask for /favicon.ico; the icon is app/icon.svg.
      { source: "/favicon.ico", destination: "/icon.svg", permanent: true },
      ...MOVED_TOOL_PATHS.flatMap((p) => [
      { source: `/${p}`, destination: `/creator-fit/${p}`, permanent: true },
      {
        source: `/${p}/:rest*`,
        destination: `/creator-fit/${p}/:rest*`,
        permanent: true,
      },
    ]),
    ];
  },
};

export default nextConfig;
