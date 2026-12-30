/** The documented recovery install (docs/operations/backup.md) matches what setup runs for each dashboard mode. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installCommand } from "../template/.lares/app/cli/src/setup.ts";

test("recovery step 3 documents the frozen install of every dashboard mode", () => {
  const doc = readFileSync(join(import.meta.dir, "../docs/operations/backup.md"), "utf8");
  const step = doc.slice(doc.indexOf("3. Reinstall the vault's dependencies"), doc.indexOf("4. From the vault folder"));
  const commands = [...step.matchAll(/^ *cd ~\/<vault>\/\.lares\/app && (bun install .*)$/gm)].map((m) => m[1]);
  // In the document's order: headless first, then desktop, web and legacy (the same full install).
  expect(commands).toEqual([installCommand("none").join(" "), installCommand(undefined).join(" ")]);
  for (const ui of ["desktop", "web"] as const) expect(installCommand(ui)).toEqual(installCommand(undefined));
});
