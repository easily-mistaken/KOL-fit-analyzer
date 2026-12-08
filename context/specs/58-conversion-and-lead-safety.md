# Unit 58: Conversion Tracking, Lead Safety and the Creator Fit Hand-off

User request, 2026-12-08: "go" on a Fable impact review. Only items that change clients, rankings, money or uptime.

## Scope

1. **Tracking.** Cloudflare Web Analytics beacon (manual snippet in `app/layout.tsx`; automatic injection never reached the edge-cached HTML) for visits. First-party events for actions: `lib/track-events.ts` (allowlist), `lib/track.ts` (sendBeacon), `components/click-tracker.tsx` (one document listener classifies links by destination: Calendly, the founder's X and Telegram, Launch Gallery, /free-video-idea; `data-placement` and `data-track` refine it; Calendly's `calendly.event_scheduled` message from the /contact embed counts as `call_booked`), `POST /api/events` into `SiteEvent`. `/admin/conversions` shows 7 and 30 day counts by event and placement, and leads by source. The visit's landing page, external referrer and utm tags are kept in sessionStorage and stored on each `VideoIdeaRequest`.
2. **Phones.** `components/agency/mobile-cta-bar.tsx`: a bottom bar (Book a call, Free video idea) after the first screen; hidden on /contact. The idea form's thank-you card leads with "Want it faster? Book a 15-min call".
3. **Lead safety.** `notifyOperator` checks Telegram accepted the message and retries once. `lib/email.ts` (Resend) emails every request to the operator and acknowledges email leads; off until `RESEND_API_KEY` and `EMAIL_FROM` are set. Admin "Replied" checkbox (`repliedAt`). Worker `lead-digest.ts` sends a daily Telegram list of requests unanswered after 24 h (only in the 04:00 UTC hour). The form promises a reply `IDEA_REPLY_TIME` ("within 24 hours", owner can change it in `video-idea-options.ts`).
4. **Creator Fit hand-off.** `components/report/studio-card.tsx` on the waiting screen and at the end of every report (owner and shared), linking to `/free-video-idea?src=creator_fit` (source `creator_fit`) and Calendly. Lead alerts for captured emails suggest the studio angle.
5. **Search.** Two comparison guides (`best-crypto-video-production-agencies`, `best-launch-video-agencies`) naming real studios, each claim verified on the studio's own site, with a disclosure that OverlapX wrote the list. Site submitted to Brave Search's URL form.
6. **Naming.** Creator Fit page: "OverlapX is the video studio behind Creator Fit, a free audience-analysis tool..." (h1 and the "OverlapX is" opening kept for Google's OAuth review); JSON-LD keeps `name: "OverlapX"`, adds `alternateName` "Creator Fit by OverlapX" and the studio as `provider`.

## Needs the owner

An OverlapX X account and LinkedIn company page (then add them to `sameAs`); a Resend account (or SMTP) to switch email on; confirm the 24 hour reply promise.
