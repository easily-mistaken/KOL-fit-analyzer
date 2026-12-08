"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight } from "lucide-react";

import { CONTACT } from "@/lib/agency/content";
import { cn } from "@/lib/utils";

/**
 * Phones only (2026-12-08): the header there is just a menu button, so after
 * the hero there was no way to book until the very bottom of a long page.
 * This bar slides in once the reader scrolls past the first screen. Hidden on
 * /contact and /free-video-idea.
 */
export function MobileCtaBar() {
  const pathname = usePathname();
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const onScroll = () => setShown(window.scrollY > window.innerHeight * 0.8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Not on /contact (the calendar is the page) or /free-video-idea (the
  // visitor is mid-form, and a fixed bar would eat typing space above the
  // phone keyboard).
  if (pathname?.startsWith("/contact") || pathname?.startsWith("/free-video-idea")) return null;

  return (
    <>
      {/* Keeps the footer's last links reachable above the bar. */}
      <div className="h-20 md:hidden" aria-hidden />
      <div
        data-placement="mobile_bar"
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 border-t border-default bg-base/90 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md transition-transform duration-300 md:hidden",
          shown ? "translate-y-0" : "pointer-events-none translate-y-full"
        )}
        aria-hidden={!shown}
      >
        <div className="flex gap-2">
          <a
            href={CONTACT.calendly}
            target="_blank"
            rel="noopener noreferrer"
            tabIndex={shown ? 0 : -1}
            className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-accent-primary text-[15px] font-medium text-accent-contrast"
          >
            Book a call <ArrowUpRight className="h-4 w-4" aria-hidden />
          </a>
          <Link
            href="/free-video-idea"
            tabIndex={shown ? 0 : -1}
            className="inline-flex h-12 flex-1 items-center justify-center rounded-full border border-strong text-[15px] font-medium text-foreground"
          >
            Free video idea
          </Link>
        </div>
      </div>
    </>
  );
}
