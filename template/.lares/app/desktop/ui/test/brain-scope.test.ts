import { describe, expect, test } from "bun:test";
import { validatedBrainScope } from "../src/lib/brain-scope.ts";

describe("launch brain scope", () => {
  test("accepts only a lower-case 16 digit hexadecimal identifier", () => {
    expect(validatedBrainScope("0123456789abcdef")).toEqual({ kind: "ready", id: "0123456789abcdef" });
    for (const invalid of [
      null,
      undefined,
      "",
      "0123456789abcde",
      "0123456789abcdef0",
      "0123456789abcdeF",
      "not-a-scope",
    ]) {
      expect(validatedBrainScope(invalid)).toEqual({ kind: "unavailable" });
    }
  });
});
