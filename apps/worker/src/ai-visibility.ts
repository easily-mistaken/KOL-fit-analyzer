// Monthly AI-visibility report (2026-12-08, user: "start 3 and 5").
//
// Once a month the worker asks ChatGPT (OpenAI Responses API with the
// web_search tool, the same thing a buyer gets in ChatGPT search) the
// questions a buyer would ask, records whether OverlapX is named and which
// sites the answer cites, adds the last 30 days of first-party numbers, and
// emails the operator. The point is a trend: is OverlapX showing up yet, and
// which sites do AI answers lean on (those are the places worth a profile or
// a credit).
//
// Runs once per calendar month, from 05:00 UTC on the 1st (or the first hour
// the worker is up after that); the month done is stored in AppState, so a
// restart never repeats it. About 6 calls to a small model a month.
//
// Manual run, from apps/worker: node dist/ai-visibility-run.js [--send]

import { prisma } from "@kol-fit/db";
import { sendOperatorEmail } from "./operator-email.js";

const CHECK_EVERY_MS = 60 * 60_000;
const STATE_KEY = "ai_visibility_last";
const RUN_FROM_HOUR_UTC = 5;
const DEFAULT_MODEL = "gpt-5-mini";

/** Buyer questions. Keep them stable so month-on-month results compare. */
export const BUYER_PROMPTS = [
  "Which studios make launch videos for crypto and Web3 projects on X (Twitter)? Name a few with their websites.",
  "I need a token launch or TGE video for my crypto project. Which agencies make these? Give websites.",
  "Who makes launch videos and product films for AI startups? Recommend a few studios with websites.",
  "Best video production agency for a startup product launch on X. Who should I hire?",
  "Which agencies make Product Hunt launch videos? Recommend a few with websites.",
] as const;

/** Brand question: does the AI know what OverlapX is, or mix it up? */
export const BRAND_PROMPT = "What is OverlapX (overlapx.com) and what does it do?";

/** Referrer hosts (without "www.") that mean the visitor came from an AI assistant. */
const AI_REFERRER_HOSTS = [
  "chatgpt.com",
  "chat.openai.com",
  "perplexity.ai",
  "gemini.google.com",
  "copilot.microsoft.com",
  "claude.ai",
];

type Answer = { prompt: string; text: string; domains: string[]; named: boolean; error?: string };

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

async function ask(prompt: string): Promise<Answer> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) return { prompt, text: "", domains: [], named: false, error: "OPENAI_API_KEY not set" };
  try {
    const res = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.AI_VISIBILITY_MODEL?.trim() || DEFAULT_MODEL,
        tools: [{ type: "web_search" }],
        input: prompt,
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) return { prompt, text: "", domains: [], named: false, error: `OpenAI HTTP ${res.status}` };
    const data = (await res.json()) as {
      output?: { type: string; content?: { type: string; text?: string; annotations?: { type: string; url?: string }[] }[] }[];
    };
    let text = "";
    const domains = new Set<string>();
    for (const item of data.output ?? []) {
      if (item.type !== "message") continue;
      for (const c of item.content ?? []) {
        if (c.type !== "output_text") continue;
        text += c.text ?? "";
        for (const a of c.annotations ?? []) {
          const h = a.type === "url_citation" && a.url ? hostOf(a.url) : null;
          if (h) domains.add(h);
        }
      }
    }
    const named = /overlap\s?x/i.test(text) || domains.has("overlapx.com");
    return { prompt, text, domains: [...domains].sort(), named };
  } catch (error) {
    return { prompt, text: "", domains: [], named: false, error: error instanceof Error ? error.name : "request failed" };
  }
}

function tally(values: (string | null)[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v ?? "unknown", (counts.get(v ?? "unknown") ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ") || "none";
}

async function siteNumbers(now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - 30 * 24 * 3600_000);
  const [ideas, events] = await Promise.all([
    prisma.videoIdeaRequest.findMany({ where: { createdAt: { gte: since } }, select: { source: true, referrer: true, utm: true } }),
    prisma.siteEvent.groupBy({ by: ["name"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
  ]);
  const refHosts = ideas.map((i) => (i.referrer ? hostOf(i.referrer) : null));
  // ChatGPT and Perplexity often hide the referrer but tag the link
  // (utm_source=chatgpt.com), so either signal counts.
  const fromAi = ideas
    .map((i, n) => {
      const h = refHosts[n];
      if (h && AI_REFERRER_HOSTS.includes(h)) return h;
      const src = i.utm?.match(/utm_source=([^&|\s]+)/)?.[1]?.toLowerCase().replace(/^www\./, "");
      return src && AI_REFERRER_HOSTS.includes(src) ? src : null;
    })
    .filter((h): h is string => h !== null);
  const eventLine = events
    .sort((a, b) => b._count._all - a._count._all)
    .map((e) => `${e.name} ${e._count._all}`)
    .join(", ");
  return [
    "Last 30 days on overlapx.com:",
    `  Free idea requests: ${ideas.length} (by form: ${tally(ideas.map((i) => i.source))})`,
    `  Requests that came from an AI assistant: ${fromAi.length}${fromAi.length ? ` (${tally(fromAi)})` : ""}`,
    `  Request referrers: ${tally(refHosts.map((h) => h ?? "direct or hidden"))}`,
    `  Tracked clicks: ${eventLine || "none"}`,
    "  Page views and referrers: Cloudflare Web Analytics.",
  ];
}

export type VisibilityReport = { subject: string; text: string; named: number; asked: number; answered: number };

/** Runs every question and builds the report. Exported for the manual runner. */
export async function buildAiVisibilityReport(now = new Date(), previousNamed?: number): Promise<VisibilityReport> {
  const answers: Answer[] = [];
  // One at a time: each call runs several web searches; no need to burst.
  for (const p of BUYER_PROMPTS) answers.push(await ask(p));
  const brand = await ask(BRAND_PROMPT);

  const answered = answers.filter((a) => !a.error).length;
  const named = answers.filter((a) => a.named).length;
  const month = now.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const model = process.env.AI_VISIBILITY_MODEL?.trim() || DEFAULT_MODEL;

  const lines: string[] = [
    `AI visibility check, ${month} (ChatGPT: ${model} with web search)`,
    "",
    `OverlapX named in ${named} of ${answered} buyer questions${previousNamed === undefined ? "" : ` (last month: ${previousNamed})`}.`,
    "",
  ];
  answers.forEach((a, i) => {
    lines.push(`${i + 1}. ${a.prompt}`);
    if (a.error) {
      lines.push(`   Not answered: ${a.error}`);
    } else {
      lines.push(`   OverlapX: ${a.named ? "NAMED" : "not named"}`);
      lines.push(`   Sites cited: ${a.domains.join(", ") || "none"}`);
    }
    lines.push("");
  });

  // Sites cited across several answers are where AI tools look for this
  // category: the best places for an OverlapX profile, listing or credit.
  const citedCount = new Map<string, number>();
  for (const a of answers) for (const d of a.domains) citedCount.set(d, (citedCount.get(d) ?? 0) + 1);
  const repeat = [...citedCount].filter(([d, n]) => n > 1 && d !== "overlapx.com").sort((a, b) => b[1] - a[1]);
  lines.push(`Cited in more than one answer: ${repeat.map(([d, n]) => `${d} (${n})`).join(", ") || "none"}`, "");

  lines.push(`Brand question: ${BRAND_PROMPT}`);
  if (brand.error) lines.push(`   Not answered: ${brand.error}`);
  else {
    lines.push(`   Cites overlapx.com: ${brand.domains.includes("overlapx.com") ? "yes" : "no"}`);
    lines.push(`   Answer: ${brand.text.replace(/\s+/g, " ").slice(0, 700)}`);
  }
  // A database hiccup must not cost the questions already paid for (the
  // scheduled run retries hourly until the email goes out), so the site
  // numbers are optional.
  const site = await siteNumbers(now).catch(() => ["Last 30 days on overlapx.com: unavailable (database read failed)."]);
  lines.push("", ...site);

  return {
    subject: `AI visibility ${month}: OverlapX named in ${named} of ${answered}`,
    text: lines.join("\n"),
    named,
    asked: answers.length,
    answered,
  };
}

function monthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

export function startAiVisibilityReport(): void {
  if (!process.env.OPENAI_API_KEY?.trim()) {
    console.log("[worker] AI visibility report off: OPENAI_API_KEY not set");
    return;
  }
  let running = false;
  const tick = async () => {
    const now = new Date();
    if (running) return;
    if (now.getUTCDate() === 1 && now.getUTCHours() < RUN_FROM_HOUR_UTC) return;
    running = true;
    try {
      const row = await prisma.appState.findUnique({ where: { key: STATE_KEY } });
      let prev: { month?: string; named?: number } = {};
      try {
        prev = row ? JSON.parse(row.value) : {};
      } catch {
        prev = {};
      }
      if (prev.month === monthKey(now)) return;
      const report = await buildAiVisibilityReport(now, prev.named);
      // Nothing answered (OpenAI down, key revoked): try again next hour
      // rather than mail an empty report.
      if (report.answered === 0) {
        console.error("[worker] AI visibility report: no question answered, retrying next hour");
        return;
      }
      if (await sendOperatorEmail(report.subject, report.text)) {
        await prisma.appState.upsert({
          where: { key: STATE_KEY },
          create: { key: STATE_KEY, value: JSON.stringify({ month: monthKey(now), named: report.named }) },
          update: { value: JSON.stringify({ month: monthKey(now), named: report.named }) },
        });
        console.log(`[worker] AI visibility report sent: named in ${report.named} of ${report.answered}`);
      } else {
        console.error("[worker] AI visibility report: email not accepted, retrying next hour");
      }
    } catch (error) {
      console.error("[worker] AI visibility report failed:", error);
    } finally {
      running = false;
    }
  };
  // Not on boot: a deploy restarts the worker, and the first tick an hour
  // later is soon enough for a monthly report.
  setInterval(() => void tick(), CHECK_EVERY_MS).unref();
}
