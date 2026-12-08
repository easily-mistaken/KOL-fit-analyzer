import { NextResponse } from "next/server";

import {
  DetailedReportRequestInputSchema,
  err,
  ok,
  type ApiResponse,
} from "@kol-fit/shared";
import { prisma } from "@kol-fit/db";

import { getCurrentUser } from "@/lib/auth";
import { buildDetailedRequestNotification, notifyOperator } from "@/lib/notify";
import { ensureOwnerId, ownedAnalysisId } from "@/lib/owner";
import { getClientIpHash } from "@/lib/client-ip";
import { allowIp } from "@/lib/ip-throttle";

// Detailed-report concierge requests (Unit 35). Public: anyone may raise a
// request at any time (this is the alternative path to the self-serve run).
// Light per-owner cap prevents spam; fulfillment is manual via the admin panel.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_DAILY_CAP = 3;

function dailyCap(): number {
  const n = Number(process.env.MAX_DETAILED_REQUESTS_PER_OWNER_PER_DAY);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : DEFAULT_DAILY_CAP;
}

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

  const parsed = DetailedReportRequestInputSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return json(
      err("validation_error", first?.message ?? "Invalid request."),
      400
    );
  }
  const input = parsed.data;

  try {
    const ownerId = await ensureOwnerId();
    const user = await getCurrentUser();

    // Email: the signed-in account's email wins; anonymous requesters must
    // provide one (Unit 36.1) so the operator can always follow up.
    const email = user?.email ?? input.email ?? null;
    if (!email) {
      return json(
        err("validation_error", "Add your email so we can follow up."),
        400
      );
    }

    // Per-IP and site-wide brakes on top of the per-browser cap below: a
    // script that drops the owner cookie gets a fresh owner every request.
    const ipHash = await getClientIpHash();
    const lastHour = await prisma.detailedReportRequest.count({
      where: { createdAt: { gte: new Date(Date.now() - 3600_000) } },
    });
    if (!allowIp("detailed", ipHash, 3, 24 * 3600_000) || lastHour >= 30) {
      return json(
        err("rate_limited", "We already have your request. We'll be in touch on Telegram soon."),
        429
      );
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recent = await prisma.detailedReportRequest.count({
      where: { ownerId, createdAt: { gte: since } },
    });
    if (recent >= dailyCap()) {
      return json(
        err(
          "rate_limited",
          "You already have recent detailed-report requests in the queue. We'll be in touch on Telegram soon."
        ),
        429
      );
    }

    const created = await prisma.detailedReportRequest.create({
      data: {
        ownerId,
        userId: user?.id ?? null,
        analysisRequestId: await ownedAnalysisId(input.analysisRequestId, ownerId),
        orgHandle: input.orgHandle ?? null,
        kolHandle: input.kolHandle ?? null,
        telegram: input.telegram,
        xHandle: input.xHandle,
        email,
        note: input.note ?? null,
      },
      select: { id: true, createdAt: true },
    });

    // Ping the operator (Unit 36) — best-effort, never blocks the response.
    void notifyOperator(
      buildDetailedRequestNotification({
        telegram: input.telegram,
        xHandle: input.xHandle,
        email,
        orgHandle: input.orgHandle,
        kolHandle: input.kolHandle,
        note: input.note,
      })
    );

    return json(ok({ id: created.id, createdAt: created.createdAt.toISOString() }), 201);
  } catch {
    return json(
      err("internal_error", "Could not save your request. Please try again."),
      500
    );
  }
}
