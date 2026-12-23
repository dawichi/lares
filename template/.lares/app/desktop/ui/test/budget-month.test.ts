/** The month the Budget page opens on (spec/finance-ledger.md, "Budget view"). */
import { expect, test } from "bun:test";
import { defaultMonth } from "../src/dates.ts";

test("the last complete month, when it has data", () => {
  expect(defaultMonth(["2026-10", "2026-11", "2026-12"], "2026-12-23")).toBe("2026-11");
  expect(defaultMonth(["2025-12", "2026-01"], "2026-01-05")).toBe("2025-12");
});

test("otherwise the latest month that isn't in the future", () => {
  expect(defaultMonth(["2026-09", "2026-12", "2027-01"], "2026-12-23")).toBe("2026-12");
  expect(defaultMonth(["2026-08", "2027-02"], "2026-12-23")).toBe("2026-08");
  expect(defaultMonth(["2027-02"], "2026-12-23")).toBe("2027-02");
  expect(defaultMonth([], "2026-12-23")).toBeUndefined();
});
