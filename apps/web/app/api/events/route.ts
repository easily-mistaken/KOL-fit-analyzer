import { NextResponse } from "next/server";

import { prisma } from "@kol-fit/db";

import { getClientIpHash } from "@/lib/client-ip";
import { allowIp } from "@/lib/ip-throttle";
import { cleanPath, cleanPlacement, isTrackEvent } from "@/lib/track-events";

// First-party conversion events (lib/track-events.ts). Public, best-effort,
// always 204 so a blocked or malformed beacon never shows an error anywhere.
// Per-IP throttle keeps a script from flooding the table.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const empty = () => new NextResponse(null, { status: 204 });

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return empty();
  }
  if (!body || typeof body !== "object") return empty();
  const { name, placement, path } = body as Record<string, unknown>;
  if (!isTrackEvent(name)) return empty();
  if (!allowIp("events", await getClientIpHash(), 120, 3600_000)) return empty();
  try {
    await prisma.siteEvent.create({
      data: {
        name,
        placement: cleanPlacement(placement),
        path: cleanPath(path),
      },
    });
  } catch {
    // best-effort
  }
  return empty();
}
