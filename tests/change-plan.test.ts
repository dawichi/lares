import { expect, test } from "bun:test";
import { reviewPlan } from "../template/.lares/app/cli/src/change-plan.ts";
import { hook } from "../template/.lares/app/cli/src/hook.ts";
import { textImage } from "../template/.lares/app/cli/src/release.ts";

import { DEMO_VAULT } from "./helpers.ts";

const before = textImage("original\n");
const after = textImage("changed\n");
const change = { path: ".lares/app/cli/src/today.ts", before, after };
const context = ["vault HEAD", "base commit", "target commit"];
const guides = ["# Migration guide"];
const review = (title = "Upgrade", inputs = context, files = [change], migration = guides) =>
  reviewPlan(title, inputs, files, migration);

test("the digest binds the operation, each release input, guide, file path, bytes, mode and link target", () => {
  const digest = review().digest;
  expect(review().digest).toBe(digest);
  for (const [index] of context.entries())
    expect(
      review(
        "Upgrade",
        context.map((item, i) => (i === index ? `${item} changed` : item)),
      ).digest,
    ).not.toBe(digest);
  expect(review("Reset").digest).not.toBe(digest);
  expect(review("Upgrade", context, [change], ["# Revised migration guide"]).digest).not.toBe(digest);
  for (const variant of [
    { ...change, path: ".lares/app/cli/src/another.ts" },
    { ...change, before: textImage("modified original\n") },
    { ...change, before: textImage("original\n", true) },
    { ...change, after: textImage("modified target\n") },
    { ...change, after: textImage("changed\n", true) },
  ])
    expect(review("Upgrade", context, [variant]).digest).not.toBe(digest);
  expect(reviewPlan("Upgrade", context, [{ ...change, before: null, after }]).digest).not.toBe(
    reviewPlan("Upgrade", context, [{ ...change, before, after: null }]).digest,
  );
  const link = { ...change, before: { ...before, symlink: "../base" }, after: { ...after, symlink: "../target" } };
  expect(review("Upgrade", context, [link]).digest).not.toBe(
    review("Upgrade", context, [{ ...link, after: { ...link.after, symlink: "../changed" } }]).digest,
  );
});

test("input enumeration order does not change the digest or the rendered review", () => {
  const second = { ...change, path: ".lares/app/cli/src/main.ts" };
  expect(review("Upgrade", context, [change, second])).toEqual(review("Upgrade", context, [second, change]));
});

test.each([
  ["Git hooks", ".lares/hooks/pre-commit", before, after],
  ["agent adapters", ".codex/hooks.json", before, after],
  ["dashboard allow-list implementation", ".lares/app/desktop/vault-access/src/lib.rs", before, after],
  [
    "dashboard allow-list configuration",
    ".lares/manifest.yaml",
    textImage("dashboard:\n  allow: [areas]\n"),
    textImage("dashboard:\n  allow: [knowledge]\n"),
  ],
  ["dashboard capabilities", ".lares/app/desktop/src-tauri/capabilities/default.json", before, after],
  ["executable permissions", ".lares/app/cli/src/today.ts", before, textImage("original\n", true)],
  ["dependencies", ".lares/app/bun.lock", before, after],
  ["release signers", ".lares/upstream-signers", before, after],
] as const)(
  "%s require terminal approval and the pre-bash hook refuses that command",
  async (_label, path, original, proposed) => {
    const plan = review("Upgrade", context, [{ path, before: original, after: proposed }]);
    expect(plan.sensitive).toBe(true);
    expect(plan.summary).not.toContain("--approve ordinary:");
    const result = await hook("pre-bash", JSON.stringify({ command: "lares upgrade apply --tag v1.1.0 --terminal" }), {
      vault: DEMO_VAULT,
    });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toMatchObject({ decision: "deny" });
  },
);
