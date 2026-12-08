import { cache } from "react";
import { cookies } from "next/headers";
import { prisma } from "@kol-fit/db";
import type { AuthUser } from "@kol-fit/auth";

// ============================================================================
// Supabase auth adapter (Unit 28) — SUPABASE MODE ONLY.
//
// Built to the current official @supabase/ssr App-Router guide
// (https://supabase.com/docs/guides/auth/server-side/nextjs — server client +
// getClaims), and kept fully isolated behind resolveAuthMode(): nothing here
// executes in dev mode, and @supabase/ssr is imported dynamically so the dev
// runtime never loads it. The server-side user is read via getClaims()
// (JWT-verified) — NEVER getSession().
// ============================================================================

/**
 * Creates a request-scoped Supabase server client wired to Next cookies, per the
 * official @supabase/ssr guide. `setAll` is wrapped in try/catch because Server
 * Components cannot write cookies (the middleware refreshes sessions instead).
 */
export async function createServerSupabase() {
  const { createServerClient } = await import("@supabase/ssr");
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component — safe to ignore; the middleware
            // refreshes the session on every request.
          }
        },
      },
    }
  );
}

type SupabaseClaims =
  | { sub?: unknown; email?: unknown; is_anonymous?: unknown; app_metadata?: { provider?: unknown; providers?: unknown } }
  | null
  | undefined;

/**
 * Sign-in is Google-only by design, but that is enforced by the login UI alone:
 * if the Supabase project ever has Email or Anonymous sign-ins enabled, a
 * script holding the public anon key could mint accounts (each with a fresh
 * analysis allowance and a self-asserted "verified" email). Only sessions that
 * came through Google count as signed in; anything else reads as anonymous.
 */
function isGoogleSession(claims: NonNullable<SupabaseClaims>): boolean {
  if (claims.is_anonymous === true) return false;
  const meta = claims.app_metadata;
  if (!meta) return false;
  if (meta.provider === "google") return true;
  return Array.isArray(meta.providers) && meta.providers.includes("google");
}

/**
 * Extracts the JWT-verified claims (getClaims, never getSession).
 *
 * Wrapped in React `cache()` so it runs AT MOST ONCE per request: several
 * callers resolve the user in a single request (e.g. the quota route calls
 * getCurrentUser AND getOwnerId), and with an HS256 project key getClaims is a
 * network round-trip to Supabase Auth — deduping it removes redundant hops.
 * Per-request scoped, so it never leaks one user's claims into another request.
 */
const readClaims = cache(async (): Promise<SupabaseClaims> => {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims as SupabaseClaims;
  return claims && isGoogleSession(claims) ? claims : null;
});

/** The signed-in Supabase user id (claims.sub), or null. */
export async function getSupabaseUserId(): Promise<string | null> {
  const claims = await readClaims();
  const sub = claims?.sub;
  return typeof sub === "string" && sub.length > 0 ? sub : null;
}

/**
 * The current Supabase user (id + email) from the JWT claims. PURE READ — no DB
 * write. This runs on every page render (the nav) and several API routes, so it
 * must not touch the database; the local `User` mirror row is maintained once at
 * login (see exchangeSupabaseCode + the /auth/callback route), not here.
 */
export async function getSupabaseUser(): Promise<AuthUser | null> {
  const claims = await readClaims();
  const sub = typeof claims?.sub === "string" ? claims.sub : null;
  if (!sub) return null;
  const email = typeof claims?.email === "string" ? claims.email : null;
  return { id: sub, email };
}

/** Upserts the local mirror row for a Supabase user. Best-effort. */
export async function mirrorUser(
  id: string,
  email: string | null
): Promise<void> {
  try {
    if (email) {
      await prisma.user.upsert({
        where: { id },
        create: { id, email, lastLoginAt: new Date() },
        update: { email, lastLoginAt: new Date() },
      });
    } else {
      // No email in the claims — keep the row present without clobbering email.
      await prisma.user.upsert({
        where: { id },
        create: { id, email: `${id}@supabase.local`, lastLoginAt: new Date() },
        update: { lastLoginAt: new Date() },
      });
    }
  } catch {
    console.error("[auth] supabase user mirror-upsert failed (non-fatal)");
  }
}

/**
 * Exchanges an OAuth code for a session (the /auth/callback flow). Returns the
 * resolved user (id + email) on success, or null. The caller mirror-upserts the
 * local `User` row — this is the one place a login writes it.
 */
export async function exchangeSupabaseCode(code: string): Promise<AuthUser | null> {
  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return null;
  const claims = await readClaims();
  const sub = typeof claims?.sub === "string" ? claims.sub : null;
  if (!sub) return null;
  const email = typeof claims?.email === "string" ? claims.email : null;
  return { id: sub, email };
}

/** Signs the Supabase user out (clears its auth cookies). Best-effort. */
export async function supabaseSignOut(): Promise<void> {
  try {
    const supabase = await createServerSupabase();
    await supabase.auth.signOut();
  } catch {
    // Ignore — sign-out is best-effort.
  }
}
