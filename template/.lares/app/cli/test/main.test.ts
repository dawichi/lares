import { expect, test } from "bun:test";
import { run } from "../src/main.ts";

test("--version prints the core version", () => {
  expect(run(["--version"])).toEqual({ code: 0, out: "0.0.0" });
});

test("unknown commands exit with code 2 and show usage", () => {
  const result = run(["frobnicate"]);
  expect(result.code).toBe(2);
  expect(result.out).toContain("Unknown command: frobnicate");
});
