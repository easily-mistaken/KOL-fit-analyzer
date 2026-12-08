// Does an X handle follow the founder's account? (2026-12-08) The free video
// idea is DMed on X only to people who follow @tanmayJain5114: that is the
// owner's rule, and it is also what lets the DM reach them. Checked with
// TwitterAPI.io (the provider Creator Fit already pays for), one cheap call
// per X request, after the form's rate limits.

import { IDEA_X_SENDER } from "@kol-fit/shared/video-idea-options";

export type FollowCheck = "follows" | "not_following" | "not_found" | "unknown";

export async function checkFollowsFounder(handle: string): Promise<FollowCheck> {
  const key = process.env.TWITTERAPI_IO_KEY?.trim();
  if (!key) return "unknown";
  const base = (process.env.TWITTERAPI_IO_BASE_URL?.trim() || "https://api.twitterapi.io").replace(/\/+$/, "");
  const url = `${base}/twitter/user/check_follow_relationship?source_user_name=${encodeURIComponent(handle)}&target_user_name=${encodeURIComponent(IDEA_X_SENDER.handle)}`;
  try {
    const res = await fetch(url, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return "unknown";
    const body = (await res.json()) as { status?: string; data?: { following?: unknown } };
    // A "failed" status is what the provider answers for a handle that does
    // not exist (verified 2026-12-08); anything else odd is "unknown".
    if (body.status === "failed") return "not_found";
    if (body.status !== "success" || typeof body.data?.following !== "boolean") return "unknown";
    return body.data.following ? "follows" : "not_following";
  } catch {
    return "unknown";
  }
}
