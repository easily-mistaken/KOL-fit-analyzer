// Email to the operator through Resend (2026-12-08). Shared by the worker's
// reports so each one does not carry its own copy. Returns false instead of
// throwing: callers decide whether a failed send is retried.

export async function sendOperatorEmail(subject: string, text: string): Promise<boolean> {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from) return false;
  const to = process.env.OPERATOR_EMAIL?.trim() || "tanmay@overlapx.com";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(10000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
