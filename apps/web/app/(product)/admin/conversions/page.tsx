import { BarChart3 } from "lucide-react";

import { prisma } from "@kol-fit/db";

import { isAdminConfigured, requireAdmin } from "@/lib/admin/auth";
import { AdminNav } from "@/components/admin/admin-nav";
import { AdminRow, AdminTable, EmptyState, NotConfigured } from "@/components/admin/primitives";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LABELS: Record<string, string> = {
  book_call_click: "Book a call clicks",
  call_booked: "Calls booked (contact page calendar)",
  dm_x_click: "DM on X clicks",
  telegram_click: "Telegram clicks",
  free_idea_click: "Free video idea link clicks",
  idea_form_start: "Free idea form started",
  idea_form_submit: "Free idea form sent",
  idea_form_error: "Free idea form errors",
  launch_gallery_click: "Launch Gallery clicks",
  creator_fit_studio_click: "Creator Fit to studio clicks",
};
const HEADLINE = ["book_call_click", "call_booked", "dm_x_click", "idea_form_start", "idea_form_submit", "creator_fit_studio_click"];

/**
 * Conversions (2026-12-08): the first-party events from lib/track-events.ts,
 * for the last 7 and 30 days. Page views live in Cloudflare Web Analytics.
 */
export default async function AdminConversionsPage() {
  if (!isAdminConfigured()) return <NotConfigured />;
  await requireAdmin();

  const now = Date.now();
  const d7 = new Date(now - 7 * 864e5);
  const d30 = new Date(now - 30 * 864e5);
  const [byPlacement30, byName7, byName30, leadsBySource] = await Promise.all([
    prisma.siteEvent.groupBy({ by: ["name", "placement"], where: { createdAt: { gte: d30 } }, _count: { _all: true } }),
    prisma.siteEvent.groupBy({ by: ["name"], where: { createdAt: { gte: d7 } }, _count: { _all: true } }),
    prisma.siteEvent.groupBy({ by: ["name"], where: { createdAt: { gte: d30 } }, _count: { _all: true } }),
    prisma.videoIdeaRequest.groupBy({ by: ["source"], where: { createdAt: { gte: d30 } }, _count: { _all: true } }),
  ]);
  const count = (rows: { name: string; _count: { _all: number } }[], name: string) =>
    rows.find((r) => r.name === name)?._count._all ?? 0;

  return (
    <div className="space-y-8">
      <AdminNav />
      <section className="space-y-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <BarChart3 className="h-5 w-5 text-accent-ink" />
          <span>Conversions</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">What visitors do on the site</h1>
        <p className="max-w-2xl text-sm text-secondary-foreground">
          Clicks and form events on overlapx.com. Visits, pages and traffic sources are in Cloudflare Web Analytics.
          Calendly links opened in a new tab count as clicks; only the calendar on /contact can report an actual booking.
        </p>
      </section>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {HEADLINE.map((name) => (
          <div key={name} className="rounded-2xl border border-default bg-surface p-4 shadow-card">
            <p className="text-xs text-muted-foreground">{LABELS[name]}</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{count(byName7, name)}</p>
            <p className="text-xs text-muted-foreground">7 days · {count(byName30, name)} in 30</p>
          </div>
        ))}
      </div>

      {byPlacement30.length === 0 ? (
        <EmptyState title="No events yet" hint="They appear here as soon as visitors click a booking link or use the form." />
      ) : (
        <AdminTable
          minWidth={640}
          head={
            <>
              <th className="px-4 py-3 font-medium">Event (30 days)</th>
              <th className="px-4 py-3 font-medium">Where</th>
              <th className="px-4 py-3 text-right font-medium">Count</th>
            </>
          }
        >
          {[...byPlacement30]
            .sort((a, b) => a.name.localeCompare(b.name) || b._count._all - a._count._all)
            .map((r) => (
              <AdminRow key={`${r.name}:${r.placement ?? ""}`}>
                <td className="px-4 py-3 text-foreground">{LABELS[r.name] ?? r.name}</td>
                <td className="px-4 py-3 text-muted-foreground">{r.placement ?? "unknown"}</td>
                <td className="px-4 py-3 text-right tabular-nums">{r._count._all}</td>
              </AdminRow>
            ))}
        </AdminTable>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-foreground">Free video idea requests by source (30 days)</h2>
        {leadsBySource.length === 0 ? (
          <p className="text-sm text-muted-foreground">No requests in the last 30 days.</p>
        ) : (
          <ul className="flex flex-wrap gap-3 text-sm">
            {leadsBySource.map((r) => (
              <li key={r.source} className="rounded-full border border-default px-3 py-1">
                {r.source}: <span className="font-semibold">{r._count._all}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
