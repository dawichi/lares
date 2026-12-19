/** "Add a view" prompts and `view_order` (v0.4.7): the new name joins an existing list for the tab, nothing else. */
import { expect, test } from "bun:test";
import { customizationPrompt, type NoteRecord, type VaultPath, type VaultSnapshot } from "@lares/core";

function note(frontmatter: Record<string, unknown>): NoteRecord {
  return {
    path: "areas/car/status.md" as VaultPath,
    frontmatter: { type: "status", area: "car", ...frontmatter },
    bodyStartLine: 1,
  } as unknown as NoteRecord;
}

function snapshotOf(frontmatter: Record<string, unknown>): VaultSnapshot {
  return {
    views: [],
    notes: [note(frontmatter)],
    registries: [],
    datasets: new Map(),
    schemas: { datasets: new Map(), registries: new Map(), types: new Map() },
  } as unknown as VaultSnapshot;
}

const costs = { kind: "new-view", placement: { area: "car", tab: "Costs" } } as const;

test("a tab with an order list gets one extra instruction: append the new name, keep the rest", () => {
  const prompt = customizationPrompt(snapshotOf({ view_order: { Costs: ["a", "b"], Log: ["z"] } }), costs);
  expect(prompt.paths).toContain("areas/car/status.md");
  expect(prompt.text).toContain("`areas/car/status.md` already lists this tab's order under `view_order.Costs`");
  expect(prompt.text).toContain("at the end of that list");
  expect(prompt.text).toContain("rename no file");
});

test("the tab matches by label as the tab routes do", () => {
  const prompt = customizationPrompt(snapshotOf({ view_order: { costs: ["a"] } }), costs);
  expect(prompt.text).toContain("`view_order.costs`");
});

test("Overview is the tab when the placement has none", () => {
  const prompt = customizationPrompt(snapshotOf({ view_order: { Overview: ["a"] } }), {
    kind: "new-view",
    placement: { area: "car" },
  });
  expect(prompt.text).toContain("`view_order.Overview`");
});

test("without a list for this tab, defaults stay alone: the status note is not named", () => {
  for (const frontmatter of [{}, { view_order: { Log: ["z"] } }, { view_order: { Costs: "a" } }, { view_order: [] }]) {
    const prompt = customizationPrompt(snapshotOf(frontmatter), costs);
    expect(prompt.paths).not.toContain("areas/car/status.md");
    expect(prompt.text).not.toContain("view_order.");
    expect(prompt.text).toContain("Change nothing else.");
  }
  const page = customizationPrompt(snapshotOf({ view_order: { Costs: ["a"] } }), {
    kind: "new-view",
    placement: "page",
  });
  expect(page.paths).not.toContain("areas/car/status.md");
});
