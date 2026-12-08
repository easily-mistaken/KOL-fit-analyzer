"use client";

import type { TrackEvent } from "@/lib/track-events";

/** Fire-and-forget: never throws, never delays navigation. */
export function track(name: TrackEvent, placement?: string | null): void {
  try {
    const body = JSON.stringify({ name, placement: placement ?? null, path: window.location.pathname });
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/api/events", new Blob([body], { type: "application/json" }));
    } else {
      void fetch("/api/events", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true });
    }
  } catch {
    // analytics must never break the page
  }
}
