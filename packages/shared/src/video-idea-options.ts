// Choices on the "Get a free video idea" form (Unit 57). Kept free of zod so
// the browser form can import them (as @kol-fit/shared/video-idea-options)
// without pulling the validation library into every agency page. The stored
// value is the key; never rename a key once rows exist (add a new one).

export const IDEA_BUDGETS = {
  under_500: "Under $500",
  "500_1000": "$500-1k",
  "1000_2500": "$1k-2.5k",
  "2500_5000": "$2.5k-5k",
  "5000_10000": "$5k-10k",
  "10000_plus": "$10k+",
} as const;

export const IDEA_STYLES = {
  motion: "Motion graphics",
  ai: "AI",
  hype: "Hype edit",
  mix: "Mix",
  unsure: "Not sure",
} as const;

// Telegram was dropped on 2026-12-08 (owner's call): ideas go out by work
// email or as an X DM from the founder's own account. No rows used it.
export const IDEA_CONTACT_CHANNELS = {
  email: "Work email",
  x: "X",
} as const;

/** The X account that DMs ideas to people who pick X (the founder's own). */
export const IDEA_X_SENDER = { handle: "tanmayJain5114", url: "https://x.com/tanmayJain5114" } as const;

// Personal and throwaway mailboxes. The form asks for a company email so the
// idea reaches a team, not a burner inbox. Families with many country domains
// (yahoo.co.uk, hotmail.fr, ...) are matched on their name label.
const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "ymail.com", "rocketmail.com", "msn.com", "icloud.com", "me.com", "mac.com",
  "aol.com", "proton.me", "protonmail.com", "protonmail.ch", "pm.me", "tutanota.com", "tutanota.de", "tuta.io",
  "tuta.com", "web.de", "mail.com", "email.com", "ya.ru", "mail.ru", "inbox.ru", "bk.ru", "list.ru", "zoho.com",
  "zohomail.com", "qq.com", "163.com", "126.com", "sina.com", "rediffmail.com", "hey.com", "fastmail.com",
  "fastmail.fm", "duck.com", "hushmail.com", "mailinator.com", "guerrillamail.com", "sharklasers.com",
  "yopmail.com", "10minutemail.com", "temp-mail.org", "tempmail.com", "dispostable.com", "trashmail.com",
]);
const FREE_EMAIL_FAMILIES = new Set(["gmail", "yahoo", "hotmail", "outlook", "live", "gmx", "yandex", "aim"]);

/** False for Gmail, Yahoo, Outlook, iCloud, Proton and other personal or throwaway mailboxes. */
export function isCompanyEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  if (!domain.includes(".")) return false;
  if (FREE_EMAIL_DOMAINS.has(domain)) return false;
  return !FREE_EMAIL_FAMILIES.has(domain.split(".")[0]);
}

export const COMPANY_EMAIL_MESSAGE = "Please use your company email. Personal addresses like Gmail or Yahoo aren't accepted.";

/** Where on the site the form was sent from. */
export const IDEA_SOURCES = ["free_idea_page", "home", "creator_fit"] as const;

/** What the form and the thank-you card promise (owner can change it here). */
export const IDEA_REPLY_TIME = "within 24 hours";

export type IdeaBudget = keyof typeof IDEA_BUDGETS;
export type IdeaStyle = keyof typeof IDEA_STYLES;
export type IdeaContactChannel = keyof typeof IDEA_CONTACT_CHANNELS;
export type IdeaSource = (typeof IDEA_SOURCES)[number];

/** How the contact reads to a person: "you@x.com", "@name on X". */
export function ideaContactLabel(channel: string, value: string): string {
  if (channel === "email") return value;
  return `@${value} on ${channel === "x" ? "X" : channel}`;
}
