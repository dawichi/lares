/**
 * Today's date for a vault: its timezone when valid, else the system's, else UTC. Pure: the caller passes the
 * instant and the system zone, so the CLI and the dashboard agree.
 */

/** The calendar date at `now` in `timeZone`; null when the zone is unknown. */
export function dateInZone(now: Date, timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
      now,
    );
  } catch {
    return null;
  }
}

export interface VaultDay {
  readonly date: string;
  /** Where the zone came from. `system` includes the last-resort UTC. */
  readonly source: "vault" | "system";
  /** The zone the date was computed in. */
  readonly zone: string;
}

export function vaultDay(timezone: string | null, now: Date, systemZone: string): VaultDay {
  if (timezone !== null) {
    const date = dateInZone(now, timezone);
    if (date !== null) return { date, source: "vault", zone: timezone };
  }
  const date = dateInZone(now, systemZone);
  if (date !== null) return { date, source: "system", zone: systemZone };
  return { date: now.toISOString().slice(0, 10), source: "system", zone: "UTC" };
}
