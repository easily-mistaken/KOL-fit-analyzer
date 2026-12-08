import { NextResponse } from "next/server";

import { prisma } from "@kol-fit/db";

// Uptime probe for monitors (UptimeRobot etc.) and scripts/healthcheck.sh on
// the VPS: 200 when the web server answers AND the database does, 503
// otherwise. Never cached (Cloudflare's cache rule skips /api), cheap, and it
// reveals nothing beyond up or down.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  let db = false;
  try {
    await Promise.race([
      prisma.$queryRaw`select 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
    ]);
    db = true;
  } catch {
    db = false;
  }
  return NextResponse.json(
    { ok: db, db: db ? "up" : "down" },
    { status: db ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
