/**
 * The icon and colour an area's `status.md` may declare (`icon`, `color`): a fixed, closed set, so the dashboard
 * only ever draws icons it ships and colours the chart palette defines. Pure (no React), so it is unit-tested
 * (test/area-icon.test.ts) and checked against the status schema (tests/area-icon-schema.test.ts).
 * An unknown or missing value means "no icon" or "no tint": it never fails and never changes the layout.
 */
import { AREA_ICONS } from "@lares/core";

export { AREA_ICONS };

export type AreaIconName = (typeof AREA_ICONS)[number];

/** Tone name -> the chart palette token its icon tint uses (both themes: the token changes with the theme). */
export const AREA_TONES = {
  blue: "chart-1",
  amber: "chart-2",
  green: "chart-3",
  rose: "chart-4",
  violet: "chart-5",
  teal: "chart-6",
} as const;

export type AreaTone = keyof typeof AREA_TONES;

const ICON_SET: ReadonlySet<string> = new Set(AREA_ICONS);

/** The declared icon when it is one of the known names (exactly as written), else undefined. */
export function areaIconName(value: unknown): AreaIconName | undefined {
  return typeof value === "string" && ICON_SET.has(value) ? (value as AreaIconName) : undefined;
}

/** The declared colour when it is one of the known tones (exactly as written), else undefined. */
export function areaTone(value: unknown): AreaTone | undefined {
  return typeof value === "string" && Object.hasOwn(AREA_TONES, value) ? (value as AreaTone) : undefined;
}
