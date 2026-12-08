"use client";

import * as React from "react";
import { CheckCircle2, Loader2, Send } from "lucide-react";

import {
  DetailedReportRequestInputSchema,
  IDEA_X_SENDER,
  type ApiResponse,
  type DetailedDelivery,
} from "@kol-fit/shared";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

// Detailed-report concierge request (Unit 35). Available at any time: the
// hands-on alternative to the self-serve run. Org/KOL prefill comes from the
// page (report CTA passes the pair + analysis id). Delivery (2026-12-08, owner:
// no Telegram for leads): an X DM from @tanmayJain5114, which needs the
// requester to follow it (the API checks), or a company email.

const DELIVERY_OPTIONS: { id: DetailedDelivery; label: string }[] = [
  { id: "x", label: "X DM" },
  { id: "email", label: "Email" },
];

type Props = {
  defaultOrgHandle?: string;
  defaultKolHandle?: string;
  analysisRequestId?: string;
  /** Kept for the page's API; delivery no longer depends on sign-in. */
  isAuthenticated?: boolean;
};

export function DetailedRequestForm({
  defaultOrgHandle,
  defaultKolHandle,
  analysisRequestId,
}: Props) {
  const [deliverVia, setDeliverVia] = React.useState<DetailedDelivery>("x");
  const [xHandle, setXHandle] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [orgHandle, setOrgHandle] = React.useState(defaultOrgHandle ?? "");
  const [kolHandle, setKolHandle] = React.useState(defaultKolHandle ?? "");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [done, setDone] = React.useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const payload: Record<string, unknown> = { deliverVia, xHandle };
    if (deliverVia === "email" && email.trim()) payload.email = email;
    if (orgHandle.trim()) payload.orgHandle = orgHandle;
    if (kolHandle.trim()) payload.kolHandle = kolHandle;
    if (note.trim()) payload.note = note;
    if (analysisRequestId) payload.analysisRequestId = analysisRequestId;

    const parsed = DetailedReportRequestInputSchema.safeParse(payload);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please check the form.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/detailed-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json()) as ApiResponse<{ id: string }>;
      if (body.ok) {
        setDone(true);
      } else {
        setError(body.error.message);
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-xl border border-success/40 bg-success/10 px-4 py-4 text-sm">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <CheckCircle2 className="h-4 w-4 text-success" />
          Request received
        </div>
        <p className="mt-1.5 text-secondary-foreground">
          {deliverVia === "x"
            ? `Your curated report will arrive as an X DM from @${IDEA_X_SENDER.handle} within a day.`
            : `Your curated report will arrive at ${email.trim().toLowerCase()} within a day.`}
        </p>
        <p className="mt-1.5 text-xs text-secondary-foreground">
          {deliverVia === "x"
            ? "If you don't see it, check your message requests on X."
            : "If you don't see it, check your spam folder."}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <Label id="dr-via-label">Send the report by</Label>
        <div role="radiogroup" aria-labelledby="dr-via-label" className="flex gap-2">
          {DELIVERY_OPTIONS.map((o) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={deliverVia === o.id}
              onClick={() => {
                setDeliverVia(o.id);
                setError(null);
              }}
              disabled={loading}
              className={
                "min-h-10 rounded-lg border px-4 text-sm font-medium transition-colors " +
                (deliverVia === o.id
                  ? "border-transparent bg-accent text-accent-foreground"
                  : "border-default bg-base text-secondary-foreground hover:bg-elevated")
              }
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="dr-x">Your X handle or profile link</Label>
        <Input
          id="dr-x"
          value={xHandle}
          onChange={(e) => setXHandle(e.target.value)}
          placeholder="@you or x.com/you"
          disabled={loading}
          required
        />
      </div>

      {deliverVia === "x" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-default bg-elevated px-4 py-3 text-sm">
          <p className="min-w-0 text-secondary-foreground">
            <span className="font-medium text-foreground">First, follow @{IDEA_X_SENDER.handle} on X.</span>{" "}
            The report comes as a DM from that account, and we check that you follow it.
          </p>
          <a
            href={`https://x.com/intent/follow?screen_name=${IDEA_X_SENDER.handle}`}
            target="_blank"
            rel="noopener"
            data-track="x_follow_click"
            data-placement="curated_report"
            className="inline-flex min-h-10 shrink-0 items-center rounded-lg bg-foreground px-3.5 text-sm font-medium text-[var(--bg-base)] hover:opacity-90"
          >
            Follow @{IDEA_X_SENDER.handle}
          </a>
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="dr-email">Company email</Label>
          <Input
            id="dr-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@yourproject.com"
            disabled={loading}
            required
          />
          <p className="text-xs text-muted-foreground">Personal addresses like Gmail or Yahoo aren&apos;t accepted.</p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="dr-org">Organization handle (optional)</Label>
          <Input
            id="dr-org"
            value={orgHandle}
            onChange={(e) => setOrgHandle(e.target.value)}
            placeholder="@yourproject"
            disabled={loading}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dr-kol">Creator handle (optional)</Label>
          <Input
            id="dr-kol"
            value={kolHandle}
            onChange={(e) => setKolHandle(e.target.value)}
            placeholder="@thekol"
            disabled={loading}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="dr-note">Anything specific you want examined? (optional)</Label>
        <Textarea
          id="dr-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Campaign goal, budget range, timing, concerns…"
          rows={3}
          maxLength={500}
          disabled={loading}
        />
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-error/40 bg-error/10 px-3 py-2.5 text-sm text-error">
          {error}
        </div>
      )}

      <div className="flex justify-end">
        <Button type="submit" disabled={loading} className="min-w-44">
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> Sending…
            </>
          ) : (
            <>
              <Send className="h-4 w-4" /> Request curated report
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
