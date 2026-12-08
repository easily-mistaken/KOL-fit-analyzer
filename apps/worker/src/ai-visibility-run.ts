// Manual run of the monthly AI-visibility report: prints it, and emails it
// only with --send. Does not touch the stored month, so the scheduled run
// still happens. Run from apps/worker (env.ts reads ../../.env):
//   node dist/ai-visibility-run.js [--send]
import "./env.js";

import { prisma } from "@kol-fit/db";
import { buildAiVisibilityReport } from "./ai-visibility.js";
import { sendOperatorEmail } from "./operator-email.js";

async function main(): Promise<void> {
  const report = await buildAiVisibilityReport();
  console.log(`${report.subject}\n\n${report.text}`);
  if (process.argv.includes("--send")) {
    console.log(`\nemail ${(await sendOperatorEmail(report.subject, report.text)) ? "sent" : "NOT sent"}`);
  }
  await prisma.$disconnect();
}

void main();
