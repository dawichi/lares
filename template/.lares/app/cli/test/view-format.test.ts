/** The views skill carries the same view format and guide as the prompts (ADR 0019, LARES-064). */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VIEW_FORMAT, VIEW_GUIDE } from "@lares/core";

test("the views skill carries the same format and guide as the prompts", () => {
  const skill = readFileSync(join(import.meta.dir, "../../../skills/lares-views/SKILL.md"), "utf8");
  for (const line of [...VIEW_FORMAT, ...VIEW_GUIDE]) expect(skill).toContain(line);
  expect(skill).toStartWith("---\nname: lares-views\n");
});
