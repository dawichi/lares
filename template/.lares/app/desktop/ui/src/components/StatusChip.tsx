/** A status chip in its status colour (lib/status.ts), the same in every view. */
import type { AgendaItem } from "@lares/core";
import type { ReactNode } from "react";
import { BADGE_TONE, statusTone } from "../lib/status.ts";
import { Badge } from "./ui/badge.tsx";

export function StatusBadge(props: { readonly status: string; readonly open?: boolean }) {
  const tone = statusTone(props.status, props.open);
  return (
    <Badge tone={BADGE_TONE[tone]} data-status-tone={tone}>
      {props.status}
    </Badge>
  );
}

export function statusChip(item: Pick<AgendaItem, "status" | "open">): ReactNode {
  return item.status === undefined ? null : <StatusBadge status={item.status} open={item.open} />;
}
