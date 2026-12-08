"use client";

import { useEffect } from "react";

import { CONTACT, LAUNCH_GALLERY } from "@/lib/agency/content";
import { track } from "@/lib/track";
import { isTrackEvent, type TrackEvent } from "@/lib/track-events";

export const LANDING_KEY = "ox_landing";

/** Which event a link is, by where it goes. */
function eventFor(href: string): TrackEvent | null {
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return null;
  }
  if (url.hostname.endsWith("calendly.com")) return "book_call_click";
  if (url.href.toLowerCase().startsWith(CONTACT.x.url.toLowerCase())) return "dm_x_click";
  if (url.href.toLowerCase().startsWith(CONTACT.telegram.url.toLowerCase())) return "telegram_click";
  if (url.hostname === new URL(LAUNCH_GALLERY.url).hostname) return "launch_gallery_click";
  if (url.origin === window.location.origin && url.pathname === "/free-video-idea") return "free_idea_click";
  return null;
}

/** Where on the page: the nearest data-placement, else header/footer/page. */
function placementFor(el: Element): string {
  const tagged = el.closest("[data-placement]");
  if (tagged) return tagged.getAttribute("data-placement") ?? "page";
  if (el.closest("header")) return "header";
  if (el.closest("footer")) return "footer";
  return "page";
}

/**
 * One document-level listener counts the clicks that matter (booking, DMs,
 * the free idea offer, Launch Gallery) without wiring every link, plus
 * Calendly's own "event scheduled" message from the /contact embed, which is
 * a real booking rather than a click.
 */
export function ClickTracker() {
  useEffect(() => {
    // First page of this visit: where they landed, who sent them, utm tags.
    // Read by the free idea form so each lead shows its channel in /admin.
    try {
      if (!sessionStorage.getItem(LANDING_KEY)) {
        const params = new URLSearchParams(window.location.search);
        const utm = [...params.entries()]
          .filter(([k]) => k.startsWith("utm_"))
          .map(([k, v]) => `${k}=${v}`)
          .join("&");
        // The referring site only (origin), never its path or query.
        let ref = "";
        try {
          const r = document.referrer ? new URL(document.referrer) : null;
          if (r && r.origin !== window.location.origin) ref = r.origin;
        } catch {
          ref = "";
        }
        sessionStorage.setItem(LANDING_KEY, JSON.stringify({ landingPath: window.location.pathname, referrer: ref, utm }));
      }
    } catch {
      // private mode: attribution is best-effort
    }
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a) return;
      // An explicit data-track (e.g. Creator Fit's studio card) wins over
      // the destination-based guess.
      const explicit = a.getAttribute("data-track");
      const name = isTrackEvent(explicit) ? explicit : eventFor(a.getAttribute("href") ?? "");
      if (name) track(name, placementFor(a));
    };
    const onMessage = (e: MessageEvent) => {
      if (!e.origin.endsWith("calendly.com")) return;
      const data = e.data as { event?: unknown } | null;
      if (data && data.event === "calendly.event_scheduled") track("call_booked", "contact_embed");
    };
    document.addEventListener("click", onClick, { capture: true });
    window.addEventListener("message", onMessage);
    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("message", onMessage);
    };
  }, []);
  return null;
}
