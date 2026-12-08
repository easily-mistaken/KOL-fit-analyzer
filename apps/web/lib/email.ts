// Transactional email through Resend's HTTP API (no SDK). Off until
// RESEND_API_KEY and EMAIL_FROM are set (e.g. EMAIL_FROM="OverlapX
// <hello@send.overlapx.com>" on a domain verified in Resend); then every
// free video idea is also emailed to the operator, and email leads get an
// automatic acknowledgement. Never throws: resolves to whether it was sent.

const TIMEOUT_MS = 8000;

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
}

export function emailEnabled(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}

export async function sendEmail(msg: EmailMessage): Promise<boolean> {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) console.error(`[email] Resend refused a message (${res.status}): ${msg.subject}`);
    return res.ok;
  } catch {
    console.error(`[email] could not reach Resend: ${msg.subject}`);
    return false;
  } finally {
    clearTimeout(timer);
  }
}
