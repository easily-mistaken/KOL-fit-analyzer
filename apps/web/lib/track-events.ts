// Allowlisted first-party conversion events (2026-12-08). Shared by the
// browser tracker and /api/events, so a typo'd or invented name is dropped
// server side. Page views are Cloudflare Web Analytics' job; these are the
// actions that turn a visitor into a lead.
export const TRACK_EVENTS = [
  "book_call_click", // any link to Calendly
  "call_booked", // Calendly's embed reported a scheduled event (/contact)
  "dm_x_click",
  "telegram_click", // no longer fired: Telegram links left the site 2026-12-09; kept for old rows
  "free_idea_click", // a link to /free-video-idea
  "launch_gallery_click",
  "idea_form_start",
  "idea_form_submit",
  "idea_form_error",
  "creator_fit_studio_click", // Creator Fit's studio card
  "x_follow_click", // the form's "Follow @tanmayJain5114" button
] as const;

export type TrackEvent = (typeof TRACK_EVENTS)[number];

export function isTrackEvent(name: unknown): name is TrackEvent {
  return typeof name === "string" && (TRACK_EVENTS as readonly string[]).includes(name);
}

/** Placements are short snake_case labels ("hero", "mobile_bar", "report"). */
export function cleanPlacement(p: unknown): string | null {
  return typeof p === "string" && /^[a-z0-9_]{1,40}$/.test(p) ? p : null;
}

/**
 * The page an event happened on, with per-user ids masked: report pages carry
 * an analysis id or a share token in the URL, which must never be stored.
 */
export function cleanPath(p: unknown): string | null {
  if (typeof p !== "string" || !p.startsWith("/")) return null;
  return p
    .slice(0, 200)
    .replace(/^\/creator-fit\/r\/[^/]+/, "/creator-fit/r/:token")
    .replace(/^\/creator-fit\/analyses\/[^/]+/, "/creator-fit/analyses/:id")
    .replace(/^\/r\/[^/]+/, "/r/:token");
}
