import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AREA_ICONS, AREA_TONES } from "../template/.lares/app/desktop/ui/src/lib/area-icon.ts";

/** The dashboard's icon and colour sets are the ones `status.md` may declare: one list, two places. */
const schema = JSON.parse(
  readFileSync(join(import.meta.dir, "..", "template", ".lares", "schemas", "types", "status.schema.json"), "utf8"),
) as { properties: Record<string, { enum?: readonly string[] }> };

test("status schema icon enum matches the dashboard's icons", () => {
  expect(schema.properties["icon"]?.enum).toEqual([...AREA_ICONS]);
});

test("status schema color enum matches the dashboard's tones", () => {
  expect(schema.properties["color"]?.enum).toEqual(Object.keys(AREA_TONES));
});
