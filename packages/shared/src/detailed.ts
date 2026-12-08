import { z } from "zod";

import { HandleSchema } from "./handle.js";
import { COMPANY_EMAIL_MESSAGE, isCompanyEmail } from "./video-idea-options.js";

// Detailed-report concierge requests (Unit 35). The operator curates and
// delivers manually. Since 2026-12-08 (owner: no Telegram for leads) the report
// goes out one of two ways, as for the free video idea: an X DM from the
// founder's account, which needs the requester to follow it (checked by the
// route), or a company email. Normalization is forgiving on input (URLs,
// @-prefixes) but strict on the stored shape.

/** How the curated report is delivered. */
export const DETAILED_DELIVERY = ["x", "email"] as const;
export type DetailedDelivery = (typeof DETAILED_DELIVERY)[number];

/** "@name", "t.me/name", "https://t.me/name" -> "name". Kept for old rows
 *  and the limit-raise "other" channel. */
export function normalizeTelegram(input: string): string {
  let s = input.trim();
  s = s.replace(/^https?:\/\//i, "");
  s = s.replace(/^(www\.)?t(elegram)?\.me\//i, "");
  s = s.replace(/^@+/, "");
  s = s.split(/[/?#]/)[0] ?? "";
  return s;
}

/** "@name", "x.com/name", "https://twitter.com/name?s=21" -> "name". */
export function normalizeXHandle(input: string): string {
  let s = input.trim();
  s = s.replace(/^https?:\/\//i, "");
  s = s.replace(/^(www\.|mobile\.)?(x|twitter)\.com\//i, "");
  s = s.replace(/^@+/, "");
  s = s.split(/[/?#]/)[0] ?? "";
  return s;
}

const X_USERNAME = /^[A-Za-z0-9_]{1,15}$/;

export const DetailedReportRequestInputSchema = z
  .object({
    deliverVia: z.enum(DETAILED_DELIVERY, { error: "Choose how we should send the report." }),
    /** Who is asking, and the DM target when deliverVia is "x". */
    xHandle: z
      .string()
      .transform(normalizeXHandle)
      .pipe(z.string().regex(X_USERNAME, "Enter a valid X handle or profile link.")),
    /** Required, and a company address, when deliverVia is "email". */
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email("Enter a valid email address."))
      .optional(),
    orgHandle: HandleSchema.optional(),
    kolHandle: HandleSchema.optional(),
    analysisRequestId: z.string().trim().min(10).max(40).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.deliverVia !== "email") return;
    if (!val.email) {
      ctx.addIssue({ code: "custom", message: "Add your company email so we can send the report.", path: ["email"] });
    } else if (!isCompanyEmail(val.email)) {
      ctx.addIssue({ code: "custom", message: COMPANY_EMAIL_MESSAGE, path: ["email"] });
    }
  });
export type DetailedReportRequestInput = z.infer<
  typeof DetailedReportRequestInputSchema
>;
