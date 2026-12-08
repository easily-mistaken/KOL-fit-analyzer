import { prisma } from "@kol-fit/db";
import {
  resolveAbuseLimits,
  type JobStatus,
  type ReportVerdict,
} from "@kol-fit/shared";

import { DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT } from "@/lib/analyses-list";
import type {
  AdminAnalysisRow,
  AdminDetailedRequestRow,
  AdminLimitRaiseRow,
  AdminOverview,
  AdminPeople,
  AdminPersonRow,
  AdminUsage,
  AdminUsageRow,
  AdminUsageTotals,
  HandleCount,
  Page,
  WindowCount,
} from "./types";

// Admin data layer (Unit 27). Every export here is a read-only projection of
// saved DB state across ALL owners — the admin panel is deliberately not
// owner-scoped (that is the whole point of it). No writes, no scoring, no
// provider calls. Access is gated upstream by requireAdmin() (lib/admin/auth.ts);
// nothing in this module authorizes anything on its own.

const TOP_HANDLES = 8; // rows in the top-KOLs / top-orgs tables
const RECENT_ANALYSES = 8; // rows in the overview activity feed
// Hard ceiling on the CRM merge. It reads three tables fully and joins them in
// memory, so it must not be allowed to grow unbounded with the user base.
const MAX_PEOPLE = 500;

/** Clamps an untrusted page size, mirroring lib/analyses-list.ts. */
function takeFor(limit: number | undefined): number {
  const n = limit ?? DEFAULT_LIST_LIMIT;
  return Math.min(Math.max(1, Math.trunc(n)), MAX_LIST_LIMIT);
}

const iso = (d: Date): string => d.toISOString();

/** Prisma Decimal (nullable) / nullable Int -> a plain number, empty === 0. */
const num = (v: { toString(): string } | number | null | undefined): number =>
  v === null || v === undefined ? 0 : Number(v);

/** Start of each rolling window. `allTime` is expressed as "no filter". */
function windowStarts(now: number): { last24h: Date; last7d: Date } {
  const hour = 60 * 60 * 1000;
  return {
    last24h: new Date(now - 24 * hour),
    last7d: new Date(now - 7 * 24 * hour),
  };
}

// The columns every AdminAnalysisRow needs. Shared by listAdminAnalyses and the
// overview's `recent` feed so the two cannot drift. Summary columns only —
// never the heavy Report.report / Report.scores JSON.
const ANALYSIS_ROW_SELECT = {
  id: true,
  createdAt: true,
  orgHandle: true,
  kolHandle: true,
  ownerId: true,
  job: { select: { status: true, attempts: true, errorCode: true, errorMessage: true } },
  report: { select: { verdict: true, overallScore: true } },
} as const;

type AnalysisRowRecord = {
  id: string;
  createdAt: Date;
  orgHandle: string;
  kolHandle: string;
  ownerId: string | null;
  job: {
    status: JobStatus;
    attempts: number;
    errorCode: string | null;
    errorMessage: string | null;
  } | null;
  report: { verdict: ReportVerdict | null; overallScore: number | null } | null;
};

function toAnalysisRow(r: AnalysisRowRecord): AdminAnalysisRow {
  return {
    id: r.id,
    createdAt: iso(r.createdAt),
    orgHandle: r.orgHandle,
    kolHandle: r.kolHandle,
    ownerId: r.ownerId,
    jobStatus: r.job?.status ?? null,
    attempts: r.job?.attempts ?? null,
    errorCode: r.job?.errorCode ?? null,
    errorMessage: r.job?.errorMessage ?? null,
    verdict: r.report?.verdict ?? null,
    overallScore: r.report?.overallScore ?? null,
  };
}

/**
 * System-wide KPIs for /admin: usage, live job state, leads, provider spend,
 * headroom against the Unit 26 caps, verdict mix, top handles and recent
 * activity. Batched into one $transaction so the page costs a single round-trip
 * rather than ~20 sequential ones.
 */
export async function getAdminOverview(): Promise<AdminOverview> {
  const { last24h, last7d } = windowStarts(Date.now());
  const in24h = { createdAt: { gte: last24h } };
  const in7d = { createdAt: { gte: last7d } };

  // Aggregate shape reused for all three spend windows.
  const spendAgg = {
    _sum: {
      costUsd: true,
      tokensIn: true,
      tokensOut: true,
      requests: true,
    },
  } as const;

  // The scalar counts/aggregates go in one $transaction (a single round-trip).
  // The groupBy calls are issued alongside it rather than inside it: Prisma
  // erases groupBy's payload types when it is passed through $transaction's
  // array overload, which would force `any`-shaped casts here. Both batches are
  // read-only, so they need no shared snapshot.
  const [scalars, groups] = await Promise.all([
    prisma.$transaction([
      prisma.analysisRequest.count({ where: in24h }),
      prisma.analysisRequest.count({ where: in7d }),
      prisma.analysisRequest.count(),

      prisma.providerUsageLog.aggregate({ ...spendAgg, where: in24h }),
      prisma.providerUsageLog.aggregate({ ...spendAgg, where: in7d }),
      prisma.providerUsageLog.aggregate(spendAgg),

      prisma.analysisRequest.findMany({
        orderBy: { createdAt: "desc" },
        take: RECENT_ANALYSES,
        select: ANALYSIS_ROW_SELECT,
      }),
    ]),
    Promise.all([
      prisma.analysisJob.groupBy({ by: ["status"], _count: { status: true } }),

      // Distinct browsers, counted in Postgres. COUNT(DISTINCT) skips NULL
      // owners (pre-cookie rows, not people). One row back, instead of one row
      // per owner pulled into Node for each window.
      prisma.$queryRaw<{ last24h: number; last7d: number; allTime: number }[]>`
        SELECT
          COUNT(DISTINCT "ownerId") FILTER (WHERE "createdAt" >= ${last24h})::int AS "last24h",
          COUNT(DISTINCT "ownerId") FILTER (WHERE "createdAt" >= ${last7d})::int AS "last7d",
          COUNT(DISTINCT "ownerId")::int AS "allTime"
        FROM "AnalysisRequest"`,

      prisma.report.groupBy({
        by: ["verdict"],
        where: { verdict: { not: null } },
        _count: { verdict: true },
      }),

      prisma.analysisRequest.groupBy({
        by: ["kolHandle"],
        _count: { kolHandle: true },
        orderBy: { _count: { kolHandle: "desc" } },
        take: TOP_HANDLES,
      }),
      prisma.analysisRequest.groupBy({
        by: ["orgHandle"],
        _count: { orgHandle: true },
        orderBy: { _count: { orgHandle: "desc" } },
        take: TOP_HANDLES,
      }),
    ]),
  ]);

  const [
    analyses24h,
    analyses7d,
    analysesAll,
    spend24h,
    spend7d,
    spendAll,
    recent,
  ] = scalars;

  const [
    jobGroups,
    [owners],
    verdictGroups,
    topKolGroups,
    topOrgGroups,
  ] = groups;

  // Every enum key must be present even with no rows, so the UI can render a
  // stable set of tiles instead of a ragged one.
  const jobs: Record<JobStatus, number> = {
    QUEUED: 0,
    RUNNING: 0,
    COMPLETED: 0,
    FAILED: 0,
  };
  for (const g of jobGroups) jobs[g.status] = g._count.status;

  const verdicts: Record<ReportVerdict, number> = {
    STRONG: 0,
    GOOD: 0,
    OKAY: 0,
    WEAK: 0,
    AVOID: 0,
  };
  for (const g of verdictGroups) {
    if (g.verdict) verdicts[g.verdict] = g._count.verdict;
  }

  const costUsd: WindowCount = {
    last24h: num(spend24h._sum.costUsd),
    last7d: num(spend7d._sum.costUsd),
    allTime: num(spendAll._sum.costUsd),
  };

  const limits = resolveAbuseLimits(process.env);

  const topKols: HandleCount[] = topKolGroups.map((g) => ({
    handle: g.kolHandle,
    count: g._count.kolHandle,
  }));
  const topOrgs: HandleCount[] = topOrgGroups.map((g) => ({
    handle: g.orgHandle,
    count: g._count.orgHandle,
  }));

  return {
    analyses: {
      last24h: analyses24h,
      last7d: analyses7d,
      allTime: analysesAll,
    },
    jobs,
    owners: {
      last24h: owners.last24h,
      last7d: owners.last7d,
      allTime: owners.allTime,
    },
    spend: {
      costUsd,
      tokensIn: {
        last24h: num(spend24h._sum.tokensIn),
        last7d: num(spend7d._sum.tokensIn),
        allTime: num(spendAll._sum.tokensIn),
      },
      tokensOut: {
        last24h: num(spend24h._sum.tokensOut),
        last7d: num(spend7d._sum.tokensOut),
        allTime: num(spendAll._sum.tokensOut),
      },
      providerRequests: {
        last24h: num(spend24h._sum.requests),
        last7d: num(spend7d._sum.requests),
        allTime: num(spendAll._sum.requests),
      },
    },
    // Headroom is measured over the same rolling 24h window the Unit 26 gate
    // uses, so these numbers match what the limiter would decide right now.
    limits: {
      analysesLast24h: analyses24h,
      globalPerDay: limits.globalPerDay,
      perOwnerPerDay: limits.perOwnerPerDay,
      maxDailySpendUsd: limits.maxDailySpendUsd,
      spendLast24hUsd: costUsd.last24h,
    },
    verdicts,
    topKols,
    topOrgs,
    recent: recent.map(toAnalysisRow),
  };
}

/**
 * Every analysis, newest first, across ALL owners — never owner-scoped. `q`
 * matches an org handle, KOL handle or owner id (case-insensitive substring).
 * `cursor` is an AnalysisRequest.id from a previous page's `nextCursor`.
 */
export async function listAdminAnalyses({
  limit,
  cursor,
  q,
}: {
  limit?: number;
  cursor?: string | null;
  q?: string | null;
} = {}): Promise<Page<AdminAnalysisRow>> {
  const take = takeFor(limit);
  const term = q?.trim();

  const rows = await prisma.analysisRequest.findMany({
    where: term
      ? {
          OR: [
            { orgHandle: { contains: term, mode: "insensitive" } },
            { kolHandle: { contains: term, mode: "insensitive" } },
            { ownerId: { contains: term, mode: "insensitive" } },
          ],
        }
      : undefined,
    orderBy: { createdAt: "desc" },
    take: take + 1, // +1 sentinel to detect a next page
    ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    select: ANALYSIS_ROW_SELECT,
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;

  return {
    items: page.map(toAnalysisRow),
    nextCursor: hasMore ? page[page.length - 1].id : null,
  };
}

/**
 * Provider spend: all-time totals per provider, plus a cursor page of the most
 * recent ProviderUsageLog rows. `cursor` is a ProviderUsageLog.id.
 */
export async function getAdminUsage({
  limit,
  cursor,
}: {
  limit?: number;
  cursor?: string | null;
} = {}): Promise<AdminUsage> {
  const take = takeFor(limit);

  // Issued in parallel rather than via $transaction: Prisma erases groupBy's
  // payload types through the $transaction array overload (see getAdminOverview).
  const [groups, rows] = await Promise.all([
    prisma.providerUsageLog.groupBy({
      by: ["provider"],
      _sum: {
        requests: true,
        tokensIn: true,
        tokensOut: true,
        costUsd: true,
      },
      _count: { _all: true },
    }),
    prisma.providerUsageLog.findMany({
      orderBy: { createdAt: "desc" },
      take: take + 1,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      select: {
        id: true,
        createdAt: true,
        provider: true,
        operation: true,
        requests: true,
        tokensIn: true,
        tokensOut: true,
        costUsd: true,
        requestId: true,
      },
    }),
  ]);

  const totals: AdminUsageTotals[] = groups
    .map((g) => ({
      provider: g.provider,
      requests: num(g._sum.requests),
      tokensIn: num(g._sum.tokensIn),
      tokensOut: num(g._sum.tokensOut),
      costUsd: num(g._sum.costUsd),
      calls: g._count._all,
    }))
    // Costliest provider first — the number the operator actually looks for.
    .sort((a, b) => b.costUsd - a.costUsd);

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;

  const items: AdminUsageRow[] = page.map((r) => ({
    id: r.id,
    createdAt: iso(r.createdAt),
    provider: r.provider,
    operation: r.operation,
    requests: r.requests,
    tokensIn: r.tokensIn,
    tokensOut: r.tokensOut,
    // Decimal | null -> number | null: keep "never logged a cost" distinct from
    // "cost was 0" on the per-row table (unlike the summed totals above).
    costUsd: r.costUsd === null ? null : Number(r.costUsd),
    requestId: r.requestId,
  }));

  return {
    totals,
    rows: { items, nextCursor: hasMore ? page[page.length - 1].id : null },
  };
}

/** Detailed-report concierge requests (Unit 35), newest first. */
export async function listAdminDetailedRequests({
  limit,
  cursor,
}: {
  limit?: number;
  cursor?: string | null;
} = {}): Promise<Page<AdminDetailedRequestRow>> {
  const take = takeFor(limit);

  const rows = await prisma.detailedReportRequest.findMany({
    orderBy: { createdAt: "desc" },
    take: take + 1,
    ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;

  const items: AdminDetailedRequestRow[] = page.map((r) => ({
    id: r.id,
    createdAt: iso(r.createdAt),
    status: r.status,
    telegram: r.telegram,
    deliverVia: r.deliverVia,
    xFollows: r.xFollows,
    xHandle: r.xHandle,
    email: r.email,
    note: r.note,
    orgHandle: r.orgHandle,
    kolHandle: r.kolHandle,
    analysisRequestId: r.analysisRequestId,
    userId: r.userId,
    fulfilledAt: r.fulfilledAt ? iso(r.fulfilledAt) : null,
  }));

  return {
    items,
    nextCursor: hasMore ? page[page.length - 1].id : null,
  };
}

/** Allowance-raise requests (Unit 47), newest first. */
export async function listAdminLimitRaiseRequests({
  limit,
  cursor,
}: {
  limit?: number;
  cursor?: string | null;
} = {}): Promise<Page<AdminLimitRaiseRow>> {
  const take = takeFor(limit);

  const rows = await prisma.limitRaiseRequest.findMany({
    orderBy: { createdAt: "desc" },
    take: take + 1,
    ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;

  const items: AdminLimitRaiseRow[] = page.map((r) => ({
    id: r.id,
    createdAt: iso(r.createdAt),
    status: r.status,
    email: r.email,
    currentLimit: r.currentLimit,
    requestedLimit: r.requestedLimit,
    contactTelegram: r.contactTelegram,
    contactX: r.contactX,
    contactEmail: r.contactEmail,
    contactOtherLabel: r.contactOtherLabel,
    contactOtherValue: r.contactOtherValue,
    note: r.note,
    userId: r.userId,
    decidedAt: r.decidedAt ? iso(r.decidedAt) : null,
  }));

  return {
    items,
    nextCursor: hasMore ? page[page.length - 1].id : null,
  };
}

/**
 * The CRM view (Unit 44): every human we can reach, as ONE row each.
 *
 * Three tables know different halves of the same person — `User` (they signed
 * in), `Lead` (they left an email), `DetailedReportRequest` (they asked for a
 * custom report) — so this merges on lowercased email. Someone who did all
 * three appears once, with all three flags set.
 *
 * Analyses are attributed through `ownerId`, which holds either a browser
 * cookie or a `User.id` (see the schema note on User). Both are collected per
 * person, so a signed-in user's runs and the runs from the browser they left
 * their email in are counted together.
 */
export async function getAdminPeople(limit = 200): Promise<AdminPeople> {
  const [users, leads, detailed] = await Promise.all([
    prisma.user.findMany({
      select: { id: true, email: true, createdAt: true, lastLoginAt: true },
      orderBy: { createdAt: "desc" },
      take: MAX_PEOPLE,
    }),
    prisma.lead.findMany({
      select: {
        email: true,
        ownerId: true,
        firstSource: true,
        orgHandle: true,
        kolHandle: true,
        createdAt: true,
        updatedAt: true,
        contactedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      take: MAX_PEOPLE,
    }),
    prisma.detailedReportRequest.findMany({
      where: { email: { not: null } },
      select: { email: true, ownerId: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: MAX_PEOPLE,
    }),
  ]);

  type Acc = {
    email: string;
    hasAccount: boolean;
    isLead: boolean;
    requestedDetailed: boolean;
    firstSource: string | null;
    ownerIds: Set<string>;
    lastPair: { orgHandle: string | null; kolHandle: string | null } | null;
    firstSeen: Date;
    lastSeen: Date;
    contactedAt: Date | null;
  };
  const byEmail = new Map<string, Acc>();

  const touch = (rawEmail: string, seen: Date): Acc => {
    const email = rawEmail.trim().toLowerCase();
    const existing = byEmail.get(email);
    if (existing) {
      if (seen < existing.firstSeen) existing.firstSeen = seen;
      if (seen > existing.lastSeen) existing.lastSeen = seen;
      return existing;
    }
    const fresh: Acc = {
      email,
      hasAccount: false,
      isLead: false,
      requestedDetailed: false,
      firstSource: null,
      ownerIds: new Set<string>(),
      lastPair: null,
      firstSeen: seen,
      lastSeen: seen,
      contactedAt: null,
    };
    byEmail.set(email, fresh);
    return fresh;
  };

  for (const u of users) {
    const p = touch(u.email, u.createdAt);
    p.hasAccount = true;
    p.ownerIds.add(u.id);
    if (u.lastLoginAt && u.lastLoginAt > p.lastSeen) p.lastSeen = u.lastLoginAt;
  }
  for (const l of leads) {
    const p = touch(l.email, l.createdAt);
    p.isLead = true;
    p.firstSource ??= l.firstSource;
    if (l.ownerId) p.ownerIds.add(l.ownerId);
    if (l.updatedAt > p.lastSeen) p.lastSeen = l.updatedAt;
    if (!p.lastPair && (l.orgHandle || l.kolHandle)) {
      p.lastPair = { orgHandle: l.orgHandle, kolHandle: l.kolHandle };
    }
    if (l.contactedAt) p.contactedAt = l.contactedAt;
  }
  for (const d of detailed) {
    if (!d.email) continue;
    const p = touch(d.email, d.createdAt);
    p.requestedDetailed = true;
    if (d.ownerId) p.ownerIds.add(d.ownerId);
  }

  // Attribute analyses in ONE grouped query rather than per person — this list
  // is operator-facing and unbounded in principle, and a query per row is how
  // an admin page quietly becomes the slowest thing in the product.
  const allOwnerIds = [...new Set([...byEmail.values()].flatMap((p) => [...p.ownerIds]))];
  const counts =
    allOwnerIds.length > 0
      ? await prisma.analysisRequest.groupBy({
          by: ["ownerId"],
          where: { ownerId: { in: allOwnerIds } },
          _count: { _all: true },
        })
      : [];
  const byOwner = new Map(counts.map((c) => [c.ownerId ?? "", c._count._all]));

  const rows: AdminPersonRow[] = [...byEmail.values()]
    .map((p) => ({
      email: p.email,
      hasAccount: p.hasAccount,
      isLead: p.isLead,
      requestedDetailed: p.requestedDetailed,
      firstSource: p.firstSource,
      analyses: [...p.ownerIds].reduce((sum, id) => sum + (byOwner.get(id) ?? 0), 0),
      lastPair: p.lastPair,
      firstSeen: p.firstSeen.toISOString(),
      lastSeen: p.lastSeen.toISOString(),
      contactedAt: p.contactedAt ? p.contactedAt.toISOString() : null,
    }))
    // Most recently active first: outreach works down from the warmest.
    .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen))
    .slice(0, Math.min(limit, MAX_PEOPLE));

  return {
    rows,
    totals: {
      people: byEmail.size,
      accounts: rows.filter((r) => r.hasAccount).length,
      leads: rows.filter((r) => r.isLead).length,
      uncontacted: rows.filter((r) => !r.contactedAt).length,
    },
  };
}
