"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Check, CheckCircle2, Mail, Plus } from "lucide-react";

import {
  COMPANY_EMAIL_MESSAGE,
  IDEA_BUDGETS,
  IDEA_REPLY_TIME,
  IDEA_STYLES,
  IDEA_X_SENDER,
  isCompanyEmail,
  type IdeaContactChannel,
  type IdeaSource,
} from "@kol-fit/shared/video-idea-options";
import { LANDING_KEY } from "@/components/click-tracker";
import { CONTACT, LAUNCH_GALLERY } from "@/lib/agency/content";
import { track } from "@/lib/track";
import { cn } from "@/lib/utils";

const FIELD =
  "w-full min-w-0 rounded-xl border border-strong bg-base px-4 text-[16px] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-accent-primary focus:ring-2 focus:ring-accent-primary/25 disabled:opacity-60";
const BRIEF_MAX = 300;

/** The X logo (lucide has none). */
function XLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

/** A numbered question: "01  What are you launching?" */
function Step({
  n,
  label,
  hint,
  htmlFor,
  children,
}: {
  n: string;
  label: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3">
      <div className="flex items-baseline gap-3">
        <span className="font-mono text-xs text-accent-ink" aria-hidden>
          {n}
        </span>
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-[15px] font-medium text-foreground">
            {label}
          </label>
        ) : (
          <span className="text-[15px] font-medium text-foreground">{label}</span>
        )}
      </div>
      {children}
      {hint ? <div className="text-sm leading-relaxed text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

/** One choice as pills: native radios (keyboard and form friendly), with a check on the picked one. */
function Pills({
  name,
  label,
  options,
  onPick,
}: {
  name: string;
  label: string;
  options: Record<string, string>;
  onPick?: () => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {Object.entries(options).map(([value, text]) => (
        <label key={value} className="group cursor-pointer">
          <input type="radio" name={name} value={value} onChange={onPick} className="peer sr-only" />
          <span className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-strong px-4 text-sm text-secondary-foreground transition-colors hover:border-foreground/40 hover:text-foreground peer-checked:border-accent-primary peer-checked:bg-accent-primary peer-checked:font-medium peer-checked:text-accent-contrast peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface">
            <Check className="hidden h-3.5 w-3.5 group-has-checked:block" aria-hidden />
            {text}
          </span>
        </label>
      ))}
    </div>
  );
}

const CHANNELS: { id: IdeaContactChannel; label: string; icon: ReactNode }[] = [
  { id: "email", label: "Work email", icon: <Mail className="h-4 w-4" aria-hidden /> },
  { id: "x", label: "X DM", icon: <XLogo className="h-3.5 w-3.5" /> },
];

type State =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "error"; message: string }
  | { kind: "done"; contact: string; channel: IdeaContactChannel };

/**
 * "Get a free video idea" (Unit 57), the same questions as the form on
 * launchgallery.video: what you are launching, a budget range and where to
 * send the idea, plus optional style and links. The idea goes to a company
 * email, or as an X DM from the founder's account (IDEA_X_SENDER). Posts to
 * /api/video-ideas, which re-checks everything.
 */
export function VideoIdeaForm({ source }: { source: IdeaSource }) {
  const uid = useId();
  const [channel, setChannel] = useState<IdeaContactChannel>("email");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [briefLength, setBriefLength] = useState(0);
  const [budgetMissing, setBudgetMissing] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const budgetRef = useRef<HTMLDivElement>(null);
  const contactRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef(false);
  const sending = state.kind === "sending";

  // A link from Creator Fit carries ?src=creator_fit, so the lead is credited
  // to the tool (the page itself is static, so read it in the browser).
  const [origin, setOrigin] = useState<IdeaSource>(source);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("src") === "creator_fit") setOrigin("creator_fit");
  }, []);

  function markStarted() {
    if (startedRef.current) return;
    startedRef.current = true;
    track("idea_form_start", origin);
  }

  // The thank-you card is much shorter than the form it replaces, so on a
  // phone it would land above the viewport: bring it into view and focus it.
  useEffect(() => {
    if (state.kind !== "done" || !doneRef.current) return;
    doneRef.current.scrollIntoView({ block: "start", behavior: "smooth" });
    doneRef.current.focus({ preventScroll: true });
  }, [state.kind]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    // Budget is checked here rather than with `required` on the hidden radios,
    // whose native bubble shows up in the wrong place on phones.
    if (!form.get("budget")) {
      track("idea_form_error", "budget_missing");
      setBudgetMissing(true);
      budgetRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
    const contact = String(form.get("contactValue") ?? "").trim();
    if (channel === "email" && contact.includes("@") && !isCompanyEmail(contact)) {
      track("idea_form_error", "personal_email");
      setContactError(COMPANY_EMAIL_MESSAGE);
      contactRef.current?.focus();
      return;
    }
    setState({ kind: "sending" });
    let landing: Record<string, string> = {};
    try {
      landing = JSON.parse(sessionStorage.getItem(LANDING_KEY) ?? "{}");
    } catch {
      // attribution is best-effort
    }
    try {
      const res = await fetch("/api/video-ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...Object.fromEntries(form.entries()), ...landing, contactChannel: channel, source: origin }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        track("idea_form_submit", origin);
        setState({ kind: "done", contact: json.data.contact || "you", channel });
      } else {
        track(
          "idea_form_error",
          res.status === 429 ? "rate_limited" : res.status === 409 ? "not_following" : "server_validation"
        );
        setState({ kind: "error", message: json?.error?.message ?? "Could not send that. Please try again." });
      }
    } catch {
      track("idea_form_error", "network");
      setState({ kind: "error", message: "Could not send that. Check your connection and try again." });
    }
  }

  if (state.kind === "done") {
    return (
      <div
        ref={doneRef}
        tabIndex={-1}
        role="status"
        className="scroll-mt-24 rounded-3xl border border-default bg-surface p-6 outline-none sm:p-8"
      >
        <CheckCircle2 className="h-9 w-9 text-accent-ink" aria-hidden />
        <h3 className="mt-4 text-2xl font-semibold tracking-tight text-foreground">Thanks, we got it.</h3>
        {state.channel === "x" ? (
          <>
            <p className="mt-2 leading-relaxed text-secondary-foreground">
              Tanmay will DM your free video idea to <span className="font-medium text-foreground">{state.contact}</span>{" "}
              from <span className="font-medium text-foreground">@{IDEA_X_SENDER.handle}</span>.
            </p>
          </>
        ) : (
          <p className="mt-2 leading-relaxed text-secondary-foreground">
            We&apos;ll email your free video idea to <span className="font-medium text-foreground">{state.contact}</span>.
          </p>
        )}
        <p className="mt-2 text-sm text-muted-foreground">You&apos;ll hear back {IDEA_REPLY_TIME}.</p>
        <a
          href={CONTACT.calendly}
          target="_blank"
          rel="noopener noreferrer"
          data-placement="idea_done"
          className="mt-6 flex min-h-14 items-center justify-between gap-4 rounded-2xl bg-accent-primary px-5 py-3 text-accent-contrast transition-colors hover:bg-accent-hover"
        >
          <span>
            <span className="block font-semibold">Want it faster? Book a 15-min call</span>
            <span className="block text-sm opacity-80">Talk it through and get a clear quote before any work starts</span>
          </span>
          <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <p className="mt-7 font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">While you wait</p>
        <ul className="mt-3 grid gap-3" data-placement="idea_done">
          <li>
            <a
              href={LAUNCH_GALLERY.url}
              target="_blank"
              rel="noopener"
              className="flex min-h-14 items-center justify-between gap-4 rounded-2xl border border-default px-5 py-3 text-foreground transition-colors hover:bg-elevated"
            >
              <span>
                <span className="block font-medium">Check out trending launch videos</span>
                <span className="block text-sm text-secondary-foreground">Launch videos that performed, with their views</span>
              </span>
              <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
          <li>
            <Link
              href="/creator-fit"
              className="flex min-h-14 items-center justify-between gap-4 rounded-2xl border border-default px-5 py-3 text-foreground transition-colors hover:bg-elevated"
            >
              <span>
                <span className="block font-medium">Check if a creator is a good fit</span>
                <span className="block text-sm text-secondary-foreground">Free with Creator Fit, before you pay for a post</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
            </Link>
          </li>
        </ul>
      </div>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      onChange={markStarted}
      className="relative overflow-hidden rounded-3xl border border-default bg-surface shadow-[0_24px_80px_-32px_rgba(0,0,0,0.6)]"
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent-primary/70 to-transparent" />
      <div className="flex items-center justify-between gap-4 border-b border-default px-6 py-4 sm:px-8">
        <p className="text-sm font-medium text-foreground">Your free video idea</p>
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">About 1 minute</p>
      </div>

      <div className="space-y-8 px-6 py-7 sm:px-8 sm:py-8">
        <Step
          n="01"
          label="What are you launching?"
          htmlFor={`${uid}-brief`}
          hint={
            <span className="flex justify-between gap-4">
              <span>A product, a feature, a token, an event. One line is enough.</span>
              <span className="shrink-0 tabular-nums" aria-hidden>
                {briefLength}/{BRIEF_MAX}
              </span>
            </span>
          }
        >
          <textarea
            id={`${uid}-brief`}
            name="brief"
            required
            minLength={3}
            maxLength={BRIEF_MAX}
            rows={3}
            autoComplete="off"
            placeholder="e.g. Our wallet's new swap feature, live next Tuesday"
            disabled={sending}
            onChange={(e) => setBriefLength(e.target.value.length)}
            className={cn(FIELD, "resize-none py-3 leading-relaxed")}
          />
        </Step>

        <div ref={budgetRef} className="scroll-mt-24">
          <Step n="02" label="Your budget">
            <Pills name="budget" label="Your budget" options={IDEA_BUDGETS} onPick={() => setBudgetMissing(false)} />
            {budgetMissing ? (
              <p role="alert" className="text-sm font-medium text-accent-ink">
                Pick a budget range.
              </p>
            ) : null}
          </Step>
        </div>

        <Step
          n="03"
          label={
            <>
              Video style <span className="font-normal text-muted-foreground">(optional)</span>
            </>
          }
        >
          <Pills name="style" label="Video style" options={IDEA_STYLES} />
        </Step>

        <Step
          n="04"
          label="Where should we send it?"
          htmlFor={`${uid}-contact`}
          hint={
            contactError ? null : channel === "email" ? (
              "Use your company email. Personal addresses like Gmail or Yahoo aren't accepted."
            ) : (
              "Enter the X handle you followed with. We check it before sending."
            )
          }
        >
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-strong p-1" role="group" aria-label="Send it by">
            {CHANNELS.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={channel === c.id}
                onClick={() => {
                  setChannel(c.id);
                  setContactError(null);
                }}
                className={cn(
                  "inline-flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-medium text-secondary-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  channel === c.id && "bg-elevated text-foreground shadow-sm"
                )}
              >
                {c.icon}
                {c.label}
              </button>
            ))}
          </div>
          {channel === "x" ? (
            <div className="rounded-xl border border-strong bg-base p-4">
              <p className="text-sm font-medium text-foreground">First, follow @{IDEA_X_SENDER.handle} on X</p>
              <p className="mt-1 text-sm leading-relaxed text-secondary-foreground">
                Your idea arrives as a DM from Tanmay, the founder, and is sent to followers only.
              </p>
              <a
                href={`https://x.com/intent/follow?screen_name=${IDEA_X_SENDER.handle}`}
                target="_blank"
                rel="noopener noreferrer"
                data-track="x_follow_click"
                data-placement="idea_form"
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full bg-foreground px-5 text-sm font-medium text-[var(--bg-base)] transition-opacity hover:opacity-90"
              >
                <XLogo className="h-3.5 w-3.5" /> Follow @{IDEA_X_SENDER.handle}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </div>
          ) : null}
          <div className="relative">
            {channel === "x" ? (
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden>
                @
              </span>
            ) : null}
            <input
              ref={contactRef}
              key={channel}
              id={`${uid}-contact`}
              name="contactValue"
              type={channel === "email" ? "email" : "text"}
              inputMode={channel === "email" ? "email" : "text"}
              autoComplete={channel === "email" ? "email" : "off"}
              autoCapitalize="none"
              spellCheck={false}
              required
              placeholder={channel === "email" ? "you@yourcompany.com" : "yourhandle"}
              aria-invalid={contactError ? true : undefined}
              aria-describedby={contactError ? `${uid}-contact-error` : undefined}
              onChange={() => setContactError(null)}
              disabled={sending}
              className={cn(FIELD, "h-12", channel === "x" && "pl-8", contactError && "border-accent-ink")}
            />
          </div>
          {contactError ? (
            <p id={`${uid}-contact-error`} role="alert" className="text-sm font-medium text-accent-ink">
              {contactError}
            </p>
          ) : null}
        </Step>

        <details className="group/links">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm text-secondary-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <Plus className="h-4 w-4 shrink-0 transition-transform group-open/links:rotate-45" aria-hidden />
            <span>
              Add your product or a video you like <span className="text-muted-foreground">(optional)</span>
            </span>
          </summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <label htmlFor={`${uid}-product`} className="text-sm font-medium text-foreground">
                Product link
              </label>
              <input
                id={`${uid}-product`}
                name="productUrl"
                inputMode="url"
                maxLength={500}
                placeholder="yourproduct.com"
                disabled={sending}
                className={cn(FIELD, "h-12")}
              />
            </div>
            <div className="grid gap-2">
              <label htmlFor={`${uid}-reference`} className="text-sm font-medium text-foreground">
                A video you like
              </label>
              <input
                id={`${uid}-reference`}
                name="referenceUrl"
                inputMode="url"
                maxLength={500}
                placeholder="From X, YouTube or Launch Gallery"
                disabled={sending}
                className={cn(FIELD, "h-12")}
              />
            </div>
          </div>
        </details>

        {/* Honeypot: hidden from people, tempting for bots. */}
        <div className="absolute -left-[9999px] h-0 w-0 overflow-hidden" aria-hidden>
          <label htmlFor={`${uid}-hp`}>Leave this field empty</label>
          <input id={`${uid}-hp`} name="hp_note" type="text" tabIndex={-1} autoComplete="off" data-1p-ignore data-lpignore="true" />
        </div>

        {state.kind === "error" ? (
          <p role="alert" className="rounded-xl border border-accent-ink/40 bg-base px-4 py-3 text-sm text-foreground">
            {state.message}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-4 border-t border-default px-6 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-secondary-foreground">
          {["Free", "No call needed", "No spam"].map((t) => (
            <li key={t} className="inline-flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-accent-ink" aria-hidden />
              {t}
            </li>
          ))}
        </ul>
        <button
          type="submit"
          disabled={sending}
          className="inline-flex h-13 shrink-0 items-center justify-center gap-2 rounded-full bg-accent-primary px-7 text-[15px] font-medium text-accent-contrast transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-base disabled:opacity-70"
        >
          {sending ? "Sending…" : "Get my free video idea"}
          {sending ? null : <ArrowRight className="h-4 w-4" aria-hidden />}
        </button>
      </div>
    </form>
  );
}
