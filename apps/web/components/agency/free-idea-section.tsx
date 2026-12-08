import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";

import { IDEA_REPLY_TIME, IDEA_X_SENDER, type IdeaSource } from "@kol-fit/shared/video-idea-options";
import { Eyebrow, Section } from "@/components/agency/section";
import { VideoIdeaForm } from "@/components/agency/video-idea-form";
import { LAUNCH_GALLERY } from "@/lib/agency/content";
import { PROJECTS } from "@/lib/agency/work";

// Its own module (not blocks.tsx) so only the pages that show the form load
// its client code.

const HOW = [
  { title: "Tell us what you're launching", body: "One line, your budget and where to reach you. About a minute." },
  { title: "We shape an idea for X", body: "A video idea built for your launch and for how the X timeline is watched." },
  {
    title: "You get it by email or DM",
    body: `To your work email, or as an X DM from Tanmay, the founder, if you follow @${IDEA_X_SENDER.handle}. Sent ${IDEA_REPLY_TIME}.`,
  },
] as const;

// Credited clients only (work.ts), so the proof line never names a brand the
// portfolio does not.
const PROOF_CLIENTS = [...new Set(PROJECTS.map((p) => p.client).filter((c): c is string => Boolean(c)))].slice(0, 4);

/**
 * "Get a free video idea" (Unit 57): the pitch beside the form. The form is
 * the same one as on launchgallery.video, so a visitor of either site gets
 * the same offer.
 */
export function FreeIdeaSection({
  source,
  headingLevel = "h2",
  crossLinks = false,
}: {
  source: IdeaSource;
  headingLevel?: "h1" | "h2";
  /** Launch Gallery and Creator Fit rows under the pitch; off where the page already promotes both nearby. */
  crossLinks?: boolean;
}) {
  const Heading = headingLevel;
  return (
    <Section id="free-video-idea" className="grid gap-10 md:grid-cols-[1fr_1.15fr] md:gap-14">
      <div className="md:sticky md:top-24 md:self-start">
        <Eyebrow>Free video idea</Eyebrow>
        <Heading className="mt-4 text-[clamp(32px,4.6vw,60px)] font-semibold leading-[0.98] tracking-[-0.035em] text-balance text-foreground">
          Not sure what your launch video should be?
        </Heading>
        <p className="mt-5 max-w-md text-base leading-relaxed text-pretty text-secondary-foreground sm:text-lg">
          Tell us what you&apos;re launching and your budget, and we&apos;ll send you a video idea for your X launch,
          free. No call needed.
        </p>
        <ol className="mt-8 grid max-w-md gap-4">
          {HOW.map((step, i) => (
            <li key={step.title} className="flex gap-4">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-strong font-mono text-xs text-accent-ink">
                {i + 1}
              </span>
              <span className="pt-1">
                <span className="block font-medium text-foreground">{step.title}</span>
                <span className="mt-0.5 block text-sm leading-relaxed text-secondary-foreground">{step.body}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-8 max-w-md text-sm leading-relaxed text-muted-foreground">
          From the studio behind launch videos for {PROOF_CLIENTS.slice(0, -1).join(", ")} and {PROOF_CLIENTS.at(-1)}.
        </p>
        {crossLinks ? (
          <ul className="mt-8 grid max-w-md gap-3">
            <li>
              <a
                href={LAUNCH_GALLERY.url}
                target="_blank"
                rel="noopener"
                className="flex min-h-14 items-center justify-between gap-4 rounded-2xl border border-default px-5 py-3 text-foreground transition-colors hover:bg-elevated"
              >
                <span>
                  <span className="block font-medium">Want references first?</span>
                  <span className="block text-sm text-secondary-foreground">Check out trending launch videos on {LAUNCH_GALLERY.name}</span>
                </span>
                <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
            <li>
              <Link
                href="/creator-fit"
                className="flex min-h-14 items-center justify-between gap-4 rounded-2xl border border-default px-5 py-3 text-foreground transition-colors hover:bg-elevated"
              >
                <span>
                  <span className="block font-medium">Paying a creator to post it?</span>
                  <span className="block text-sm text-secondary-foreground">Check if they fit with Creator Fit, free</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
              </Link>
            </li>
          </ul>
        ) : null}
      </div>
      <VideoIdeaForm source={source} />
    </Section>
  );
}
