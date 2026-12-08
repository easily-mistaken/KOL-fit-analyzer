import { NextResponse } from "next/server";

import {
  IDEA_BUDGETS,
  IDEA_REPLY_TIME,
  IDEA_STYLES,
  IDEA_X_SENDER,
  VideoIdeaInputSchema,
  err,
  ideaContactLabel,
  ok,
  type ApiResponse,
} from "@kol-fit/shared";
import { prisma } from "@kol-fit/db";

import { getClientIpHash } from "@/lib/client-ip";
import { checkFollowsFounder } from "@/lib/x-follow";
import { CONTACT } from "@/lib/agency/content";
import { emailEnabled, sendEmail } from "@/lib/email";
import { buildVideoIdeaNotification, notifyOperator } from "@/lib/notify";
import { ensureOwnerId } from "@/lib/owner";

// "Get a free video idea" (Unit 57). Public, no account: the visitor says what
// they are launching, a budget range and where to send the idea; the operator
// is pinged on Telegram and replies by hand. Mirrors launchgallery.video.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Per browser and per IP per day, and site-wide per hour (bounds the Telegram pings). */
const PER_CLIENT_PER_DAY = 3;
const SITE_PER_HOUR = 40;
/** Acknowledgement emails to visitors, site-wide per hour. */
const ACKS_PER_HOUR = 10;

function json<T>(body: ApiResponse<T>, status: number): NextResponse {
  return NextResponse.json(body, { status });
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(err("validation_error", "Invalid JSON body."), 400);
  }

  // Honeypot: people never see this field. Pretend it worked so bots move on.
  if (body && typeof body === "object" && String((body as Record<string, unknown>).hp_note ?? "").trim() !== "") {
    return json(ok({ contact: "" }), 201);
  }

  const parsed = VideoIdeaInputSchema.safeParse(body);
  if (!parsed.success) {
    // Our messages are worded for people; zod's own defaults ("Invalid
    // input: ...") are not, so those become a generic line.
    const first = parsed.error.issues[0];
    const message = first?.message && !first.message.startsWith("Invalid input") ? first.message : "Please check the form.";
    return json(err("validation_error", message), 400);
  }
  const input = parsed.data;

  try {
    const ownerId = await ensureOwnerId();
    // Null without the trusted proxy header (local dev): then only the cookie
    // and site-wide caps apply.
    const ipHash = await getClientIpHash();
    const now = Date.now();
    const day = new Date(now - 24 * 3600_000);
    const [mine, fromIp, site] = await Promise.all([
      prisma.videoIdeaRequest.count({ where: { ownerId, createdAt: { gte: day } } }),
      ipHash ? prisma.videoIdeaRequest.count({ where: { ipHash, createdAt: { gte: day } } }) : Promise.resolve(0),
      prisma.videoIdeaRequest.count({ where: { createdAt: { gte: new Date(now - 3600_000) } } }),
    ]);
    if (mine >= PER_CLIENT_PER_DAY || fromIp >= PER_CLIENT_PER_DAY) {
      return json(
        err("rate_limited", "We already have your request. Message us on X or Telegram if you need anything else."),
        429
      );
    }
    if (site >= SITE_PER_HOUR) {
      return json(
        err("rate_limited", "We're getting a lot of requests right now. Please try again in an hour, or message us on X."),
        429
      );
    }

    // X requests: the visitor must follow the founder's account (owner's rule;
    // it is also what lets the DM reach them). A provider outage never loses
    // the lead: it is accepted and marked unverified.
    let xFollows: boolean | null = null;
    if (input.contactChannel === "x") {
      const follow = await checkFollowsFounder(input.contactValue);
      if (follow === "not_found") {
        return json(err("validation_error", `We couldn't find @${input.contactValue} on X. Check the spelling.`), 400);
      }
      if (follow === "not_following") {
        return json(
          err(
            "validation_error",
            `Please follow @${IDEA_X_SENDER.handle} on X first, then send again. That's how Tanmay's DM with your idea can reach you.`
          ),
          409
        );
      }
      xFollows = follow === "follows" ? true : null;
    }

    const row = await prisma.videoIdeaRequest.create({
      data: {
        ownerId,
        brief: input.brief,
        budget: input.budget,
        style: input.style,
        contactChannel: input.contactChannel,
        contactValue: input.contactValue,
        productUrl: input.productUrl,
        referenceUrl: input.referenceUrl,
        source: input.source,
        ipHash,
        referrer: input.referrer,
        landingPath: input.landingPath,
        utm: input.utm,
        xFollows,
      },
      select: { id: true },
    });

    const contact = ideaContactLabel(input.contactChannel, input.contactValue);
    const summary = buildVideoIdeaNotification({
      brief: input.brief,
      budget: IDEA_BUDGETS[input.budget],
      style: input.style ? IDEA_STYLES[input.style] : null,
      contact:
        input.contactChannel === "x"
          ? `${contact} (${xFollows ? "follows you" : "follow not verified"})`
          : contact,
      productUrl: input.productUrl,
      referenceUrl: input.referenceUrl,
      source: [input.source, input.utm, input.referrer].filter(Boolean).join(" | "),
    });
    // Two channels to the operator (Telegram, plus email when configured) so
    // one failing never loses a lead; email leads also get an acknowledgement.
    void notifyOperator(summary);
    if (emailEnabled()) {
      void sendEmail({
        to: process.env.OPERATOR_EMAIL?.trim() || CONTACT.email,
        subject: `Free video idea request: ${input.brief.slice(0, 60)}`,
        text: summary,
        ...(input.contactChannel === "email" ? { replyTo: input.contactValue } : {}),
      });
      // The acknowledgement goes to an address the visitor typed, so it must
      // not become a spam relay: no visitor text in it, one per address per
      // day, and its own site-wide hourly cap.
      const [sameAddress, acksLastHour] =
        input.contactChannel === "email"
          ? await Promise.all([
              prisma.videoIdeaRequest.count({
                where: { contactChannel: "email", contactValue: input.contactValue, createdAt: { gte: day }, NOT: { id: row.id } },
              }),
              prisma.videoIdeaRequest.count({
                where: { contactChannel: "email", createdAt: { gte: new Date(now - 3600_000) } },
              }),
            ])
          : [1, 0];
      if (input.contactChannel === "email" && sameAddress === 0 && acksLastHour <= ACKS_PER_HOUR) {
        void sendEmail({
          to: input.contactValue,
          replyTo: CONTACT.email,
          subject: "Got it: your free video idea from OverlapX",
          text: [
            "Hi,",
            "",
            "Thanks for asking OverlapX for a free video idea.",
            `Tanmay will send yours ${IDEA_REPLY_TIME}.`,
            "",
            `Want to talk it through sooner? Book a 15-minute call: ${CONTACT.calendly}`,
            "",
            "Our work: https://overlapx.com/work",
            "",
            "OverlapX, launch videos for crypto, AI and startup brands on X",
          ].join("\n"),
        });
      }
    }

    return json(ok({ id: row.id, contact }), 201);
  } catch {
    return json(err("internal_error", "Could not send that right now. Please try again, or message us on X."), 500);
  }
}
