import { AnalysisForm } from "@/components/analysis-form";

// Since Unit 54 this page (/creator-fit) is the "application homepage" set on
// Google's OAuth consent screen; the site root is the agency.
//
// The "About OverlapX" block below the form is not decoration: Google's OAuth
// verification rejects a homepage that does not state the app's purpose, and
// rejects an app name that does not appear on the homepage in the same form as
// the consent screen. The marketing headline ("Know who actually listens")
// satisfies neither on its own, so this says the plain thing plainly. Keep the
// literal string "OverlapX" and the sign-in explanation if you rewrite it.
function AboutOverlapX() {
  const steps = [
    "Enter two public X handles (your brand's and the creator's), plus any context about your product.",
    "Creator Fit reads their public posts and the accounts that engage with them, then classifies that audience.",
    "You get a fit verdict with a score breakdown and the evidence behind it, so you can judge it yourself.",
  ];

  return (
    <section className="mx-auto mt-10 max-w-2xl space-y-5 border-t border-default px-4 pt-10">
      <div className="space-y-3">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          About OverlapX
        </h2>
        <p className="text-sm leading-relaxed text-secondary-foreground">
          OverlapX is a video studio for brands on X, and Creator Fit is its free
          audience-analysis tool for brands deciding whether to pay a creator on
          X (Twitter). Follower counts say nothing about who is listening, so
          Creator Fit looks at the accounts that actually engage with a creator
          and scores how well that audience matches the people you are trying to
          reach.
        </p>
      </div>

      <ol className="space-y-3">
        {steps.map((step, i) => (
          <li key={i} className="flex gap-3 text-sm text-secondary-foreground">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-primary text-[11px] font-semibold text-accent-contrast">
              {i + 1}
            </span>
            <span className="leading-relaxed">{step}</span>
          </li>
        ))}
      </ol>

      <p className="text-sm leading-relaxed text-secondary-foreground">
        You can run analyses without an account. Signing in with Google is
        optional and is used only to identify you so your saved reports follow
        you across devices. OverlapX requests nothing from your Google account
        beyond your name and email address.
      </p>
    </section>
  );
}

// Machine-readable statement of the same facts, for the automated half of
// Google's review: the application's name, what it is, and what it does.
const APP_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  // `name` stays "OverlapX": it must match the Google OAuth consent screen.
  // The alternate name and provider say what the tool is versus the company
  // (2026-12-08: "OverlapX" was being read as a software product).
  name: "OverlapX",
  alternateName: ["Creator Fit by OverlapX", "OverlapX Creator Fit"],
  url: "https://overlapx.com/creator-fit",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  description:
    "Creator Fit by OverlapX is a free audience-analysis tool for brands deciding whether to pay a creator on X (Twitter). It reads a creator's public posts and the accounts that engage with them, then scores how well that audience matches the people a brand wants to reach. OverlapX itself is a video studio that makes launch videos for crypto, AI and startup brands on X.",
  provider: {
    "@type": "ProfessionalService",
    "@id": "https://overlapx.com/#organization",
    name: "OverlapX",
    url: "https://overlapx.com/",
  },
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  privacyPolicy: "https://overlapx.com/privacy",
  termsOfService: "https://overlapx.com/terms",
};

export default function CreatorFitPage() {
  return (
    <section className="rounded-2xl border border-default bg-base">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(APP_JSON_LD) }}
      />
      <div className="relative flex flex-col items-center gap-8 px-4 py-12 sm:py-16">
        <div className="max-w-2xl text-center">
          <span className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-secondary-foreground">
            <span className="h-2 w-2 rounded-[2px] bg-accent-primary" />
            {/* The brand name stays in this line verbatim: Google's OAuth review
                checks the consent-screen app name is visible on the homepage. */}
            OverlapX · Audience intelligence
          </span>
          {/* The app name leads the <h1> because Google's OAuth review compares
              the consent-screen name against the homepage's main heading, and
              failed twice while this read "Know who actually listens" alone. */}
          <h1 className="mt-5 text-4xl font-semibold tracking-tight text-foreground sm:text-[52px] sm:leading-[1.02]">
            OverlapX
            <span className="mt-2 block text-2xl text-secondary-foreground sm:text-[30px] sm:leading-[1.1]">
              Know who actually listens
            </span>
          </h1>
          {/* First paragraph names the app and states its purpose in one
              sentence, above the fold. Google's OAuth review reads the top of
              the homepage for both; keep "OverlapX is" leading this line. */}
          <p className="mx-auto mt-4 max-w-lg text-base leading-relaxed text-secondary-foreground">
            <strong className="font-medium text-foreground">OverlapX</strong> is
            the video studio behind Creator Fit, a free audience-analysis tool
            for brands deciding whether to pay a creator on X. Followers are
            cheap to buy. Before you pay, find out whether the people who
            actually engage with them are the people you want to reach.
          </p>
        </div>

        {/* focal point: the analysis form */}
        <div className="relative w-full max-w-2xl">
          <div className="pointer-events-none absolute -inset-3 rounded-[28px] bg-accent-primary/15 blur-2xl" />
          <div className="relative">
            <AnalysisForm />
          </div>
        </div>

        <AboutOverlapX />
      </div>
    </section>
  );
}
