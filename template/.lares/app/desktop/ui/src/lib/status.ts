/**
 * Status colours (spec/ui.md, Colour): each status value gets one tone, the same in the agenda list, board,
 * calendar, item sheet and board views. Status words vary by vault, so they are grouped by meaning; an unknown
 * value falls back to open or done from the schema's own `open` list. Pure (test/status.test.ts).
 */
export type StatusTone = "open" | "waiting" | "pending" | "done" | "dropped" | "late";

const GROUPS: Readonly<Record<Exclude<StatusTone, "late">, readonly string[]>> = {
  done: ["done", "finished", "closed", "complete", "completed", "resolved", "paid", "accepted", "returned"],
  dropped: ["dropped", "dismissed", "cancelled", "canceled", "abandoned", "declined", "rejected", "archived"],
  waiting: ["waiting", "blocked", "on-hold", "on hold", "paused", "deferred", "snoozed"],
  pending: ["pending", "scheduled", "planned", "todo", "to-do", "backlog", "queued", "new"],
  open: ["open", "active", "playing", "in-progress", "in progress", "doing", "started", "ongoing", "reading"],
};

export function statusTone(status: string, open?: boolean): StatusTone {
  const word = status.trim().toLowerCase();
  for (const [tone, words] of Object.entries(GROUPS) as [Exclude<StatusTone, "late">, readonly string[]][]) {
    if (words.includes(word)) return tone;
  }
  return open === false ? "done" : "open";
}

/** The badge tone of each status tone (components/ui/badge.tsx). */
export const BADGE_TONE = {
  open: "primary",
  waiting: "violet",
  pending: "warning",
  done: "success",
  dropped: "neutral",
  late: "danger",
} as const satisfies Record<StatusTone, string>;

/** A left bar or dot in the status colour (the calendar's pills, board column headings). */
export const STATUS_BORDER: Readonly<Record<StatusTone, string>> = {
  open: "border-primary",
  waiting: "border-violet",
  pending: "border-warning",
  done: "border-success",
  dropped: "border-muted-foreground",
  late: "border-destructive",
};

export const STATUS_DOT: Readonly<Record<StatusTone, string>> = {
  open: "bg-primary",
  waiting: "bg-violet",
  pending: "bg-warning",
  done: "bg-success",
  dropped: "bg-muted-foreground",
  late: "bg-destructive",
};
