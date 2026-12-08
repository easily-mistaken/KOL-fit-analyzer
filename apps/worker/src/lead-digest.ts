// Daily "still waiting" reminder for free video idea requests (2026-12-08).
// Once a day, during the DIGEST_HOUR_UTC hour, DMs the
// operator bot a list of requests that are over 24 hours old and not yet
// marked Replied in /admin/video-ideas. Nothing is sent when nothing waits.

import { prisma } from "@kol-fit/db";

const CHECK_EVERY_MS = 10 * 60_000;
const SENT_KEY = "lead_digest_last_sent_day";
/** 04:00 UTC is 09:30 in India, where the operator works. */
const DIGEST_HOUR_UTC = 4;
const WAITING_AFTER_MS = 24 * 3600_000;

async function sendTelegram(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!token || !chatId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false; // never log the error: the URL carries the bot token
  }
}

/** Email copy of the digest (Resend), so a dead Telegram bot cannot hide it. */
async function sendEmail(subject: string, text: string): Promise<boolean> {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from) return false;
  const to = process.env.OPERATOR_EMAIL?.trim() || "tanmay@overlapx.com";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(10000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Builds the reminder text, or null when nothing is waiting. Exported for checks. */
export async function buildLeadDigest(now = new Date()): Promise<string | null> {
  const waiting = await prisma.videoIdeaRequest.findMany({
    where: { repliedAt: null, createdAt: { lt: new Date(now.getTime() - WAITING_AFTER_MS) } },
    orderBy: { createdAt: "asc" },
    take: 10,
    select: { brief: true, contactChannel: true, contactValue: true, createdAt: true },
  });
  if (waiting.length === 0) return null;
  const total = await prisma.videoIdeaRequest.count({
    where: { repliedAt: null, createdAt: { lt: new Date(now.getTime() - WAITING_AFTER_MS) } },
  });
  const lines = [`⏰ ${total} free video idea request${total === 1 ? "" : "s"} still waiting for a reply:`];
  for (const w of waiting) {
    const days = Math.floor((now.getTime() - w.createdAt.getTime()) / (24 * 3600_000));
    const who = w.contactChannel === "email" ? w.contactValue : `@${w.contactValue} (X)`;
    lines.push(`• ${w.brief.slice(0, 70)} | ${who} | ${days}d`);
  }
  const base = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (base) lines.push(`${base}/admin/video-ideas (tick Replied once answered)`);
  return lines.join("\n");
}

export function startLeadDigest(): void {
  let running = false;
  const tick = async () => {
    const now = new Date();
    if (now.getUTCHours() !== DIGEST_HOUR_UTC || running) return;
    const day = now.toISOString().slice(0, 10);
    running = true;
    try {
      // The sent day is stored in the DB, so a restart or deploy inside the
      // digest hour never sends it twice; a failed send is retried on the
      // next 10-minute tick within the hour.
      const last = await prisma.appState.findUnique({ where: { key: SENT_KEY } });
      if (last?.value === day) return;
      const text = await buildLeadDigest(now);
      // Sent if either channel accepted it (both are tried).
      const delivered = text === null ? true : (await Promise.all([sendTelegram(text), sendEmail("Free video idea requests waiting for a reply", text)])).some(Boolean);
      if (delivered) {
        await prisma.appState.upsert({
          where: { key: SENT_KEY },
          create: { key: SENT_KEY, value: day },
          update: { value: day },
        });
      }
    } catch (error) {
      console.error("[worker] lead digest failed:", error);
    } finally {
      running = false;
    }
  };
  void tick();
  setInterval(() => void tick(), CHECK_EVERY_MS).unref();
}
