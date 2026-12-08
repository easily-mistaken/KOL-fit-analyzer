"use client";

import * as React from "react";

/** "Replied" checkbox for a free video idea request (admin queue). */
export function IdeaRepliedToggle({ id, replied }: { id: string; replied: boolean }) {
  const [on, setOn] = React.useState(replied);
  const [busy, setBusy] = React.useState(false);

  async function toggle() {
    const next = !on;
    setBusy(true);
    setOn(next);
    try {
      const res = await fetch("/api/admin/video-ideas", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, replied: next }),
      });
      if (!res.ok) setOn(!next);
    } catch {
      setOn(!next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" checked={on} onChange={toggle} disabled={busy} className="h-4 w-4 accent-[var(--accent-primary)]" />
      <span className={on ? "text-foreground" : "font-medium text-accent-ink"}>{on ? "Replied" : "Waiting"}</span>
    </label>
  );
}
