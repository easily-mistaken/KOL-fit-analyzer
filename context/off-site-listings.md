# Off-site listings: kit and tracker

Started 2026-12-08 (user: "make sure it makes the website's SEO better").

## Why

As of 2026-12-08 there is no third-party page about OverlapX anywhere: no
LinkedIn company page, Crunchbase, Clutch or any directory, and a web search
for "OverlapX" returns only other companies named Overlap. ChatGPT already
describes OverlapX correctly when asked by name, because it reads
overlapx.com, but it never recommends it for buyer questions. Those answers
cite directories and "best agencies" lists (Clutch and Sortlist show up in all
major AI engines' most-cited sources), agency blogs, and studios' own sites.
Google weighs independent mentions and links the same way. So the work is:
put OverlapX on the sources those answers read, with identical facts
everywhere, then point the site's `sameAs` at every profile so search
engines join them into one entity.

Measure with the monthly AI-visibility email (`apps/worker/src/ai-visibility.ts`):
"named in N of 5" and "cited in more than one answer". Baseline December
2026: named in 0 of 5.

## Rules for every listing

- Copy below, word for word. Same name ("OverlapX", never "Overlap X" or
  "OverlapX Studio"), same URL (https://overlapx.com), same email.
- No prices on overlapx.com (owner decision). Directories that require one
  (owner, 2026-12-08): lowest budget range only, Sortlist starting price
  EUR 1000, DesignRush hourly $25-49 and minimum budget $1,000-$10,000;
  Clutch takes N/A.
- Credited clients only: Outcome, R8, Webacy, Nosana, Avena, CashXChain.
  Never name Superteam, World or Build Station Georgia.
- No em or en dashes.
- Logo: `~/overlapx-assets/listing/overlapx-logo-400.png` (400x400).
  Cover: `~/overlapx-assets/listing/overlapx-cover-1200x630.png`.
- After each profile goes live: add its URL to the table below and to
  `sameAs` in `apps/web/lib/agency/seo.ts`.

## Copy

**Name:** OverlapX

**Website:** https://overlapx.com

**Email:** tanmay@overlapx.com

**Tagline (under 60 characters):** Launch videos for crypto, AI and startup brands on X

**Short description (under 160 characters):**
OverlapX is a video studio making launch videos, motion graphics and AI films
for crypto, AI and startup brands on X. Delivered in 4-5 days.

**Long description:**
OverlapX is a video production studio for brands that launch on X (Twitter).
We make launch videos, motion graphics, AI films and hype edits for crypto
projects, AI companies and startups: the teaser before the date, the
launch-day video that explains the product, and the short cuts that keep the
feed moving after. Every video is built for the X timeline, readable on mute
with the hook in the first second, and delivered in every format (16:9, 1:1,
9:16, 4:5). Turnaround is 4-5 days, and clients pay only once they love the
video. Clients include Outcome, R8, Webacy, Nosana, Avena and CashXChain.

**Services:** Launch videos; Crypto and Web3 video production; AI video
production; Motion graphics; Token launch and TGE videos; Mainnet launch
videos; Product Hunt launch videos; Explainer videos; Hype videos.

**Industries:** Cryptocurrency and Web3; Artificial intelligence; SaaS and
startups; Fintech.

**Portfolio (title, client, link):**
- Sports markets go live, Outcome: https://overlapx.com/work/outcome-sports-markets
- Pick a side, R8: https://overlapx.com/work/r8-pick-a-side
- DD AI launch, Webacy: https://overlapx.com/work/webacy-dd-ai
- Out of GPU memory, Nosana: https://overlapx.com/work/nosana-gpu-rental
- One eSIM, everywhere, Avena: https://overlapx.com/work/avena-esim
- Global business accounts launch, CashXChain: https://overlapx.com/work/cashxchain-launch

**Service pages to link where a field allows more than one URL:**
https://overlapx.com/launch-videos, https://overlapx.com/crypto-video-production,
https://overlapx.com/ai-video-production

**Founder:** Tanmay Jain, https://www.linkedin.com/in/tanmay-jain5/

**Owner facts (2026-12-08):** location India, remote, no city (country only
wherever the form allows it); founded 2025; team size 2-9. The owner chose
not to make a LinkedIn company page for now.

## Priority and tracker

| # | Where | Why it matters | Status | Profile URL |
|---|-------|----------------|--------|-------------|
| 1 | LinkedIn company page | Strongest entity signal; Google and AI read it | skipped by owner for now | |
| 2 | Clutch (free profile) | Among the most-cited sources in AI agency answers; rank needs 2-3 client reviews | steps 1-3 filled (goal, company, size N/A); owner to fill HQ address and phone, then service lines | |
| 3 | Sortlist (free profile) | Also in every major AI engine's top cited sources | profile filled (team 2, English, Video Production from EUR 1000); owner to add address and phone, then manager account | |
| 4 | Crunchbase (free) | Company facts source for AI tools and data sites | owner signup in progress | |
| 5 | DesignRush (free listing) | Has crypto-filtered video production lists that rank on Google | step 1 saved as draft (rate $25, budget $1,000-$10,000); owner to add phone | |
| 6 | GoodFirms (free) | Agency directory, indexed lists by service | owner signup needed | |
| 7 | Product Hunt: launch Creator Fit | Free tool, a real launch page that AI and Google index; links back | copy ready, gallery in `~/overlapx-assets/listing/producthunt/`; waiting for a report link from the owner | |
| 8 | Client reviews on Clutch from Avena, Webacy, CashXChain | Reviews are what move Clutch lists; ask the clients who gave testimonials | todo | |

## Product Hunt: Creator Fit

Not on Product Hunt yet (checked 2026-12-08). Four other products there are
called "Overlap", so the name always carries the brand.

- **Name:** Creator Fit by OverlapX
- **Link:** https://overlapx.com/creator-fit
- **Tagline (60 max):** See who actually engages with an X creator before you pay
- **Description (260 max):** Paste your brand's X handle and a creator's. Creator Fit reads the creator's public posts and the accounts that engage with them, classifies that audience, and scores how well it matches the people you want to reach, with the evidence. Free.
- **Topics:** Marketing, Twitter, Analytics, Influencer marketing
- **Pricing:** Free
- **Thumbnail:** `~/overlapx-assets/listing/overlapx-logo-400.png`
- **Gallery:** screenshots of /creator-fit and of one report the owner is happy to show (no report is public by default; pick one from your history).
- **Maker comment:**
  Hi Product Hunt. I run OverlapX, a small studio that makes launch videos
  for brands on X. Brands kept asking us which creators to pay to share
  their launch, and follower counts were no help: they are cheap to buy and
  say nothing about who is listening. So we built Creator Fit. You give it
  your handle and a creator's, it looks at the accounts that actually like,
  reply and repost, and tells you whether that audience is yours, with the
  posts and accounts behind the score so you can check it. It is free, and
  no account is needed. I would love to hear which signal you would want
  added next.
