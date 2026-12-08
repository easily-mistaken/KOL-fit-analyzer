import { NextResponse } from "next/server";

import { err, ok, type ApiResponse } from "@kol-fit/shared";
import { prisma } from "@kol-fit/db";

import { isAdminRequest } from "@/lib/admin/auth";

// Unread badge for the free video idea queue (Unit 57): counts UNSEEN rows.
// Opening /admin/video-ideas marks everything seen.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json<T>(body: ApiResponse<T>, status: number): NextResponse {
  return NextResponse.json(body, { status });
}

export async function GET(): Promise<NextResponse> {
  if (!(await isAdminRequest())) {
    return json(err("unauthorized", "Admin session required."), 401);
  }
  try {
    const newCount = await prisma.videoIdeaRequest.count({ where: { seenAt: null } });
    return json(ok({ newCount }), 200);
  } catch {
    return json(err("internal_error", "Could not load counts."), 500);
  }
}

/** Marks a request answered (or not): `{ id, replied: boolean }`. */
export async function PATCH(request: Request): Promise<NextResponse> {
  if (!(await isAdminRequest())) {
    return json(err("unauthorized", "Admin session required."), 401);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(err("validation_error", "Invalid JSON body."), 400);
  }
  const { id, replied } = (body ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || id.length < 10 || id.length > 40 || typeof replied !== "boolean") {
    return json(err("validation_error", "Invalid id or replied flag."), 400);
  }
  try {
    const row = await prisma.videoIdeaRequest.update({
      where: { id },
      data: { repliedAt: replied ? new Date() : null },
      select: { id: true, repliedAt: true },
    });
    return json(ok({ id: row.id, repliedAt: row.repliedAt?.toISOString() ?? null }), 200);
  } catch {
    return json(err("not_found", "Request not found."), 404);
  }
}
