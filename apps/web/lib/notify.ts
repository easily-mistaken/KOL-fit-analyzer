// Operator alerts (Unit 36).
//
// SCOPE, because this is easy to misread: the bot behind these env vars is
// PRIVATE. It exists solely to DM the operator when a lead lands, so follow-up
// doesn't depend on anyone remembering to open the admin panel. It is never
// shown to users, users never message it, and nothing is ever delivered TO a
// user through it — outreach happens from the operator's own account, using
// the handle the requester supplied. (A user-facing "open @bot and tap Start"
// flow did exist and was removed in Unit 45: a public bot is a second product
// surface to run, and it bought nothing that a personal DM doesn't.)
//
// Fire-and-forget: never throws, and a notification failure must never fail the
// user-facing request. Silent no-op when the env vars are unset.

import { emailEnabled, sendEmail } from "@/lib/email";

const TIMEOUT_MS = 5000;

async function sendTelegramOnce(token: string, chatId: string, text: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    // Do not log the error object: the request URL contains the bot token.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Best-effort operator alert, on every channel that is configured: Telegram
 * (checked and retried once) and, since 2026-12-08, email to OPERATOR_EMAIL.
 * The email copy matters: the Telegram bot token was revoked and left blank,
 * and before this only the free-idea form emailed, so curated-report requests
 * and email leads reached nobody. Never throws; resolves to whether any
 * channel accepted it, and logs a total failure so it shows up in journalctl.
 */
export async function notifyOperator(
  text: string,
  opts: { subject?: string; replyTo?: string; email?: boolean } = {}
): Promise<boolean> {
  const sends: Promise<boolean>[] = [];
  if (opts.email !== false && emailEnabled()) {
    sends.push(
      sendEmail({
        to: process.env.OPERATOR_EMAIL?.trim() || "tanmay@overlapx.com",
        subject: opts.subject ?? text.split("\n")[0].replace(/^\W+\s*/, "").slice(0, 120),
        text,
        ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
      })
    );
  }
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (token && chatId) {
    sends.push(
      (async () => {
        if (await sendTelegramOnce(token, chatId, text)) return true;
        await new Promise((r) => setTimeout(r, 1500));
        return sendTelegramOnce(token, chatId, text);
      })()
    );
  }
  if (sends.length === 0) return false;
  const delivered = (await Promise.all(sends)).some(Boolean);
  if (!delivered) console.error("[notify] operator alert not delivered on any channel:", text.split("\n")[0]);
  return delivered;
}

/** Compact operator-facing summary of a new detailed-report request. */
export function buildDetailedRequestNotification(input: {
  deliverVia: "x" | "email";
  xHandle: string;
  xFollows?: boolean | null;
  email?: string | null;
  orgHandle?: string | null;
  kolHandle?: string | null;
  note?: string | null;
}): string {
  const lines = ["🔔 New detailed-report request"];
  if (input.orgHandle || input.kolHandle) {
    lines.push(`Pair: @${input.orgHandle ?? "?"} × @${input.kolHandle ?? "?"}`);
  }
  if (input.deliverVia === "x") {
    const follows = input.xFollows === true ? "follows you" : "follow not checked";
    lines.push(`Send to: X DM @${input.xHandle} (${follows})`);
    if (input.email) lines.push(`Email: ${input.email}`);
  } else {
    lines.push(`Send to: email ${input.email ?? "?"}`);
    lines.push(`X: @${input.xHandle}`);
  }
  if (input.note) {
    const note = input.note.length > 120 ? `${input.note.slice(0, 120)}…` : input.note;
    lines.push(`Note: ${note}`);
  }
  const base = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (base) lines.push(`${base.replace(/\/+$/, "")}/admin/detailed`);
  return lines.join("\n");
}

/** Compact operator-facing summary of a captured email (Unit 44). Sent to the
 *  same Telegram channel as detailed-report requests: a lead is only worth
 *  capturing if someone actually follows up, and polling the admin panel is not
 *  a follow-up mechanism. */
export function buildLeadNotification(input: {
  email: string;
  source: string;
  orgHandle?: string | null;
  kolHandle?: string | null;
  returning: boolean;
}): string {
  const lines = [
    input.returning ? "🔁 Returning lead" : "📥 New email captured",
    `Email: ${input.email}`,
    `Where: ${input.source}`,
  ];
  if (input.orgHandle || input.kolHandle) {
    lines.push(`Looking at: @${input.orgHandle ?? "?"} × @${input.kolHandle ?? "?"}`);
    // They are a brand about to pay a creator: a studio prospect too.
    lines.push("Studio angle: offer a free video idea or a call for the post.");
  }
  const base = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (base) lines.push(`${base.replace(/\/+$/, "")}/admin/people`);
  return lines.join("\n");
}

/** Compact operator-facing summary of a new allowance-raise request (Unit 47).
 *  Leads the message with the contact channels, since the whole point of the
 *  ask is to have a way to reach them for feedback. */
export function buildLimitRaiseNotification(input: {
  email?: string | null;
  currentLimit: number;
  requestedLimit: number;
  contactX?: string | null;
  contactEmail?: string | null;
  contactOtherLabel?: string | null;
  contactOtherValue?: string | null;
  note?: string | null;
}): string {
  const lines = [
    "⬆️ New analysis-limit raise request",
    `Wants: ${input.currentLimit} → ${input.requestedLimit} analyses`,
  ];
  if (input.email) lines.push(`Account: ${input.email}`);
  const contacts: string[] = [];
  if (input.contactX) contacts.push(`X @${input.contactX}`);
  if (input.contactEmail) contacts.push(`Email ${input.contactEmail}`);
  if (input.contactOtherLabel && input.contactOtherValue) {
    contacts.push(`${input.contactOtherLabel}: ${input.contactOtherValue}`);
  }
  if (contacts.length) lines.push(`Reach them: ${contacts.join(" | ")}`);
  if (input.note) {
    const note = input.note.length > 120 ? `${input.note.slice(0, 120)}…` : input.note;
    lines.push(`Note: ${note}`);
  }
  const base = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (base) lines.push(`${base.replace(/\/+$/, "")}/admin/upgrades`);
  return lines.join("\n");
}

/**
 * A browser's FIRST analysis (Unit 46) — a new user showing up, not a click.
 *
 * Deliberately not sent on every run: an alert that fires on all activity is
 * one you learn to ignore, which quietly costs you the two alerts above that
 * actually carry a contact. This fires once per owner, ever.
 *
 * `email` is present only when they were signed in — that is the difference
 * between "someone new is trying it" and "someone new is trying it AND you can
 * reach them", so it leads the message when known.
 */
export function buildFirstRunNotification(input: {
  orgHandle: string;
  kolHandle: string;
  email?: string | null;
}): string {
  const lines = [
    input.email ? "🌱 New signed-in user, first run" : "🌱 New visitor, first run",
  ];
  if (input.email) lines.push(`Email: ${input.email}`);
  lines.push(`Analysing: @${input.orgHandle} × @${input.kolHandle}`);
  if (!input.email) lines.push("No contact yet — anonymous browser.");
  const base = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (base) {
    // /admin/people is keyed by EMAIL, so an anonymous visitor is provably not
    // on it — linking there would send you looking for someone who cannot be
    // found. Their run is on /admin/analyses. (Caught in live verification.)
    const path = input.email ? "/admin/people" : "/admin/analyses";
    lines.push(`${base.replace(/\/+$/, "")}${path}`);
  }
  return lines.join("\n");
}

/** Compact operator-facing summary of a "free video idea" request (Unit 57). */
export function buildVideoIdeaNotification(input: {
  brief: string;
  budget: string;
  style: string | null;
  contact: string;
  productUrl: string | null;
  referenceUrl: string | null;
  source: string;
}): string {
  const lines = [
    "💡 Free video idea request",
    `Launching: ${input.brief}`,
    `Budget: ${input.budget}${input.style ? ` | Style: ${input.style}` : ""}`,
    `Send to: ${input.contact}`,
  ];
  if (input.productUrl) lines.push(`Product: ${input.productUrl}`);
  if (input.referenceUrl) lines.push(`Reference: ${input.referenceUrl}`);
  lines.push(`From: ${input.source}`);
  const base = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (base) lines.push(`${base.replace(/\/+$/, "")}/admin/video-ideas`);
  return lines.join("\n");
}
