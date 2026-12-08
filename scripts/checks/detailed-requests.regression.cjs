// Unit 35 regression: detailed-report request input normalization. Verifies
// telegram (old rows) / x handle normalization (@ strips, t.me / x.com / twitter.com URL
// extraction), shape validation, optional pair handles (normalized), and the
// note cap.
//
// Run after `pnpm build`:  node scripts/checks/detailed-requests.regression.cjs
// (or `pnpm check:detailed-requests`). Offline — no network, no keys, no DB.

const {
  DetailedReportRequestInputSchema,
  normalizeTelegram,
  normalizeXHandle,
} = require("../../packages/shared/dist/index.js");

let pass = 0, fail = 0;
const ck = (n, c) => { console.log((c ? "OK   " : "FAIL ") + n); c ? pass++ : fail++; };

// --- normalizers -----------------------------------------------------------------
ck("telegram: @ stripped", normalizeTelegram("@crypto_pj") === "crypto_pj");
ck("telegram: t.me URL", normalizeTelegram("https://t.me/crypto_pj") === "crypto_pj");
ck("telegram: t.me short + trailing path", normalizeTelegram("t.me/crypto_pj?start=x") === "crypto_pj");
ck("x: @ stripped", normalizeXHandle("@haydenzadams") === "haydenzadams");
ck("x: x.com URL", normalizeXHandle("https://x.com/haydenzadams") === "haydenzadams");
ck("x: twitter.com URL with query", normalizeXHandle("https://twitter.com/haydenzadams?s=21") === "haydenzadams");
ck("x: mobile URL", normalizeXHandle("mobile.twitter.com/haydenzadams") === "haydenzadams");

// --- schema (2026-12-08: delivery is an X DM or a company email, no Telegram) ----
const base = { deliverVia: "x", xHandle: "x.com/someone" };
const good = DetailedReportRequestInputSchema.safeParse(base);
ck("minimal X-DM input parses + normalizes", good.success && good.data.deliverVia === "x" && good.data.xHandle === "someone");
ck("X delivery needs no email", good.success && good.data.email === undefined);
ck("telegram is no longer accepted as a delivery", DetailedReportRequestInputSchema.safeParse({ deliverVia: "telegram", xHandle: "someone" }).success === false);
ck("missing delivery rejected", DetailedReportRequestInputSchema.safeParse({ xHandle: "someone" }).success === false);

const full = DetailedReportRequestInputSchema.safeParse({ ...base, orgHandle: "@Uniswap", kolHandle: "https err" });
ck("invalid kol handle rejected", full.success === false);

const withPair = DetailedReportRequestInputSchema.safeParse({
  ...base,
  orgHandle: "@Uniswap",
  kolHandle: "@haydenzadams",
  analysisRequestId: "cmrltnjle0004fck7zi5ocsa1",
  note: "focus on developer adoption",
});
ck("pair handles normalized like analysis handles", withPair.success && withPair.data.orgHandle === "uniswap" && withPair.data.kolHandle === "haydenzadams");

ck("bad x handle rejected", DetailedReportRequestInputSchema.safeParse({ deliverVia: "x", xHandle: "way-too-long-for-an-x-handle-here" }).success === false);
ck("note over 500 chars rejected", DetailedReportRequestInputSchema.safeParse({ ...base, note: "x".repeat(501) }).success === false);
ck("empty inputs rejected", DetailedReportRequestInputSchema.safeParse({ deliverVia: "x", xHandle: "" }).success === false);

// --- email delivery: a company address is required -------------------------------
const mail = { deliverVia: "email", xHandle: "someone" };
const withEmail = DetailedReportRequestInputSchema.safeParse({ ...mail, email: "  PJ@Project.XYZ " });
ck("company email normalized to lowercase", withEmail.success && withEmail.data.email === "pj@project.xyz");
ck("email delivery without email rejected", DetailedReportRequestInputSchema.safeParse(mail).success === false);
ck("email delivery with Gmail rejected", DetailedReportRequestInputSchema.safeParse({ ...mail, email: "pj@gmail.com" }).success === false);
ck("invalid email rejected", DetailedReportRequestInputSchema.safeParse({ ...mail, email: "not-an-email" }).success === false);

// --- limit-raise contact: X handle replaces Telegram ------------------------------
const { LimitRaiseRequestInputSchema } = require("../../packages/shared/dist/index.js");
const lr = LimitRaiseRequestInputSchema.safeParse({ contactX: "https://x.com/someone" });
ck("limit raise: X contact normalized", lr.success && lr.data.contactX === "someone");
ck("limit raise: no contact rejected", LimitRaiseRequestInputSchema.safeParse({}).success === false);

console.log(`\nDETAILED REQUESTS REGRESSION (35): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
