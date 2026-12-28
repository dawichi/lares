/**
 * Date fields of a chart's rows, read as local dates (spec/ui.md, Charts).
 *
 * Rows carry dates as text (`2026-03-01`). Vega turns a text value into a date with `Date.parse`, which reads a
 * date without a time as midnight UTC, while every time unit (`yearmonth`, `month`, …), axis label and tooltip is
 * local. West of UTC, midnight UTC is still the evening before, so a row dated the 1st fell in the previous month.
 * A date and time without an offset (`2026-03-01T00:00:00`) is local in every engine, so a date-only value in a
 * temporal field is given a local midnight. Pure: the rows and the spec are never changed.
 */
import type { ChartRow } from "@lares/core";

const MAX_DEPTH = 64;
/** `2026`, `2026-03` or `2026-03-01`: the forms `Date.parse` reads as UTC. A time or an offset is left alone. */
const DATE_ONLY = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** The fields the chart reads as dates: a temporal channel or a time unit, in any layer, facet, condition or transform. */
export function temporalFields(chart: unknown): Set<string> {
  const fields = new Set<string>();
  const walk = (value: unknown, depth: number): void => {
    if (depth > MAX_DEPTH || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    const node = value as Record<string, unknown>;
    if (typeof node["field"] === "string" && (node["type"] === "temporal" || node["timeUnit"] !== undefined))
      fields.add(node["field"]);
    for (const child of Object.values(node)) walk(child, depth + 1);
  };
  walk(chart, 0);
  return fields;
}

/** A date written without a time, as a local date and time; any other value unchanged. */
export function localDate(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const match = DATE_ONLY.exec(value);
  if (match === null) return value;
  return `${match[1]}-${match[2] ?? "01"}-${match[3] ?? "01"}T00:00:00`;
}

/** The rows with each date-only value of the chart's temporal fields read as a local date. */
export function localDateRows(chart: unknown, rows: readonly ChartRow[]): ChartRow[] {
  const fields = [...temporalFields(chart)];
  if (fields.length === 0) return [...rows];
  return rows.map((row) => {
    let out: ChartRow | null = null;
    for (const field of fields) {
      const value = row[field];
      const local = localDate(value);
      if (local === value) continue;
      out ??= { ...row };
      out[field] = local as string;
    }
    return out ?? row;
  });
}
