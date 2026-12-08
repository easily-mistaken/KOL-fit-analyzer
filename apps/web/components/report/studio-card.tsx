import Link from "next/link";
import { ArrowRight, ArrowUpRight, Clapperboard } from "lucide-react";

import { CONTACT, TURNAROUND } from "@/lib/agency/content";
import { cn } from "@/lib/utils";

/**
 * Creator Fit to studio hand-off (2026-12-08). The people running this tool
 * are brands about to pay a creator to post, i.e. the studio's buyers, yet the
 * tool never mentioned the videos. Shown on the waiting screen and at the end
 * of every report (owner and shared). Clicks count as creator_fit_studio_click
 * by placement; an idea sent from here is credited to source "creator_fit".
 */
export function StudioCard({ placement, compact = false }: { placement: "waiting" | "report"; compact?: boolean }) {
  return (
    <section
      data-placement={`creator_fit_${placement}`}
      className={cn("rounded-2xl border border-default bg-surface", compact ? "mt-6 p-4" : "p-5 sm:p-6")}
    >
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-content-center rounded-xl bg-accent/10 text-accent-ink">
          <Clapperboard className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-foreground">
            {placement === "waiting" ? "Planning a post with a creator?" : "Paying a creator to post? Make the video worth it."}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-secondary-foreground">
            Creator Fit is made by OverlapX, a video studio. We make launch videos for crypto, AI and startup brands on
            X, delivered in {TURNAROUND}, and you pay only once you love it.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href="/free-video-idea?src=creator_fit"
              data-track="creator_fit_studio_click"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
            >
              Get a free video idea <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <a
              href={CONTACT.calendly}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-default px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-elevated"
            >
              Book a call <ArrowUpRight className="h-4 w-4" aria-hidden />
            </a>
            {compact ? null : (
              <Link
                href="/work"
                data-track="creator_fit_studio_click"
                className="inline-flex min-h-10 items-center rounded-lg px-2 text-sm text-secondary-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                See our work
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
