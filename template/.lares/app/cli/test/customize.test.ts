/**
 * Customization prompts (LARES-044): every vault path a generated prompt names must be one the pre-write hook lets
 * an agent write, so an agent following the prompt is never sent where it would be blocked. Checked with the real
 * hook, on a vault with no views.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { customizationPrompt } from "@lares/core";
import { checkVault, snapshotOf } from "./customize-check.ts";
import { fullVault } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const c of cleanups) c();
});

describe("customization prompts only name paths the pre-write hook allows", () => {
  test("a vault with no views gets a generated example", async () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    const snapshot = await snapshotOf(v.dir);
    expect(snapshot.views).toEqual([]);
    expect(customizationPrompt(snapshot, { kind: "new-view", placement: "page" }).text).toContain("An example:");
    expect(await checkVault(v.dir)).toEqual([]);
  }, 30_000);
});
