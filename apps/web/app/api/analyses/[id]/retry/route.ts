import { NextResponse } from "next/server";

import { err, isInputErrorCode, ok, type ApiResponse } from "@kol-fit/shared";
import { prisma } from "@kol-fit/db";
import { enqueueAnalysisRun } from "@kol-fit/queue";

import { isAdminRequest } from "@/lib/admin/auth";
import { getClientIpHash } from "@/lib/client-ip";
import { getOwnerId } from "@/lib/owner";
import { checkAnalysisRateLimit } from "@/lib/rate-limit";

// Manual retry for FAILED analyses (Unit 40). Human-initiated complement to
// the worker's auto-retry for transient errors. Near-free thanks to the
// provider caches; still subject to the daily abuse caps (a retry re-spends).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Paid runs per analysis are bounded by this plus the worker's automatic
// budget: a manual retry is allowed only while attempts < 4, and each manual
// retry gets up to ANALYSIS_MAX_ATTEMPTS automatic tries of its own (counted
// from the attempts at retry time, passed as attemptBase).
const MAX_TOTAL_ATTEMPTS = 4;

function json<T>(body: ApiResponse<T>, status: number): NextResponse {
  return NextResponse.json(body, { status });
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id } = await params;
  try {
    const request = await prisma.analysisRequest.findUnique({
      where: { id },
      include: { job: true },
    });
    if (!request || !request.job) {
      return json(err("not_found", "Analysis not found."), 404);
    }
    const ownerId = await getOwnerId();
    const isOwner = Boolean(request.ownerId) && request.ownerId === ownerId;
    if (!isOwner && !(await isAdminRequest())) {
      return json(err("not_found", "Analysis not found."), 404);
    }

    if (request.job.status !== "FAILED") {
      return json(err("conflict", "Only failed analyses can be retried."), 409);
    }
    // A typo'd handle or a creator with nothing to measure fails the same way
    // every time; re-running would only re-spend. Point at a new analysis.
    if (isInputErrorCode(request.job.errorCode)) {
      return json(
        err(
          "conflict",
          "Retrying won't change this result. Check the handles and start a new analysis."
        ),
        409
      );
    }
    if (request.job.attempts >= MAX_TOTAL_ATTEMPTS) {
      return json(
        err("rate_limited", "This analysis has been retried too many times."),
        429
      );
    }
    // Daily abuse caps still apply — a retry re-spends provider calls.
    if (request.ownerId) {
      const decision = await checkAnalysisRateLimit(
        request.ownerId,
        await getClientIpHash()
      );
      if (!decision.allowed) {
        return json(err("rate_limited", decision.message), 429);
      }
    }

    // Claim the FAILED -> QUEUED transition atomically. The status check above
    // is a separate read, so a double-click (or two tabs) could both pass it
    // and enqueue two paid runs; only one conditional update can match.
    const claimed = await prisma.analysisJob.updateMany({
      where: { id: request.job.id, status: "FAILED" },
      data: {
        status: "QUEUED",
        errorCode: null,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        failedAt: null,
      },
    });
    if (claimed.count === 0) {
      return json(err("conflict", "Only failed analyses can be retried."), 409);
    }

    try {
      const pgBossJobId = await enqueueAnalysisRun({
        requestId: request.id,
        jobId: request.job.id,
        // Fresh automatic retry budget for this human retry: the worker counts
        // only attempts above this number.
        attemptBase: request.job.attempts,
      });
      // Best-effort bookkeeping (mirrors the create route).
      await prisma.analysisJob
        .update({ where: { id: request.job.id }, data: { pgBossJobId } })
        .catch(() => {});
    } catch {
      // Enqueue failed — revert so the job doesn't sit QUEUED forever.
      await prisma.analysisJob
        .update({
          where: { id: request.job.id },
          data: {
            status: "FAILED",
            errorCode: "enqueue_failed",
            errorMessage: "Could not re-queue the analysis. Please try again.",
            failedAt: new Date(),
          },
        })
        .catch(() => {});
      return json(err("internal_error", "Could not re-queue the analysis."), 500);
    }

    return json(ok({ id: request.id, status: "QUEUED" }), 200);
  } catch {
    return json(err("internal_error", "Could not retry the analysis."), 500);
  }
}
