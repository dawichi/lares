import { expect, test } from "bun:test";
import { viewSpansRow } from "../src/lib/vault-model.ts";

test("only normal charts share rows on wide area tabs", () => {
  expect(viewSpansRow({ kind: "chart" })).toBe(false);
  expect(viewSpansRow({ kind: "chart", size: "normal" })).toBe(false);
  expect(viewSpansRow({ kind: "chart", size: "wide" })).toBe(true);
  for (const kind of ["table", "stat", "board"] as const) expect(viewSpansRow({ kind })).toBe(true);
});
