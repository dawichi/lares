import { expect, test } from "bun:test";
import { statusTone } from "../src/lib/status.ts";

test("status values map to one tone by meaning, with the schema's open list as the fallback", () => {
  expect(["open", "waiting", "pending", "done", "dropped"].map((s) => statusTone(s))).toEqual([
    "open",
    "waiting",
    "pending",
    "done",
    "dropped",
  ]);
  expect(statusTone("Finished")).toBe("done");
  expect(statusTone("backlog")).toBe("pending");
  expect(statusTone("dismissed")).toBe("dropped");
  expect(statusTone("active")).toBe("open");
  expect(statusTone("ripening", true)).toBe("open");
  expect(statusTone("ripened", false)).toBe("done");
});
