/**
 * Customization prompts (LARES-044): every vault path a generated prompt names must be one the pre-write hook lets
 * an agent write, so an agent following the prompt is never sent where it would be blocked. Checked with the real
 * hook, on the demo vault.
 */
import { describe, expect, test } from "bun:test";
import { BunVaultReader } from "../template/.lares/app/cli/src/fs-reader.ts";
import { allowed, checkVault, everyPrompt, snapshotOf } from "../template/.lares/app/cli/test/customize-check.ts";
import {
  agendaRecords,
  buildSnapshot,
  customizationPrompt,
  DEFAULT_PREFERENCES,
  parseYamlMapping,
  readVaultFiles,
  vaultPreferences,
} from "../template/.lares/app/core/src/index.ts";
import { DEMO_VAULT } from "./helpers.ts";

describe("customization prompts only name paths the pre-write hook allows", () => {
  test("the check itself rejects a denied path", async () => {
    expect((await allowed(DEMO_VAULT, ".lares/app/desktop/ui/src/App.tsx")).ok).toBe(false);
    expect((await allowed(DEMO_VAULT, "sources/media-log/x.csv")).ok).toBe(false);
    expect((await allowed(DEMO_VAULT, ".lares/views/x.view.yaml")).ok).toBe(true);
  });

  test("demo vault: every prompt, with and without a request", async () => {
    const snapshot = await snapshotOf(DEMO_VAULT);
    expect(snapshot.views.length).toBeGreaterThan(0);
    expect(everyPrompt(snapshot, "").length).toBeGreaterThan(3);
    expect(await checkVault(DEMO_VAULT)).toEqual([]);
  }, 30_000);
});

describe("prompt content", () => {
  test("a new view names the vault's real sources and fields, and the request", async () => {
    const snapshot = await snapshotOf(DEMO_VAULT);
    const prompt = customizationPrompt(
      snapshot,
      { kind: "new-view", placement: { area: "media-log" } },
      "Games finished per month",
    );
    expect(prompt.text).toContain("> Games finished per month");
    expect(prompt.text).toContain("placement: { area: media-log }");
    expect(prompt.text).toMatch(/- dataset media-log\.games: .*status \(/);
    expect(prompt.text).toMatch(/- registry loops: .*status \(open \| waiting \| done \| dropped\)/);
    expect(prompt.text).toContain("Never use the keys url, href, loader, data or datasets");
  });

  test("customizing a view shows its file and current content", async () => {
    const snapshot = await snapshotOf(DEMO_VAULT);
    const prompt = customizationPrompt(snapshot, { kind: "edit-view", view: "games-by-status" });
    expect(prompt.paths).toEqual([".lares/views/games-by-status.view.yaml"]);
    expect(prompt.text).toContain("Edit only `.lares/views/games-by-status.view.yaml`");
    expect(prompt.text).toContain("title: Games by status");
  });

  test("a date source lists the schemas with date fields and which are on the agenda", async () => {
    const snapshot = await snapshotOf(DEMO_VAULT);
    const prompt = customizationPrompt(snapshot, { kind: "agenda-source" });
    expect(prompt.paths).toContain(".lares/schemas/registries/loops.schema.json");
    expect(prompt.text).toMatch(/registry loops .*review \(on the agenda\)/);
  });
});

describe("preferences prompt", () => {
  test("the YAML it asks for is valid in the manifest and reads back as the same preferences", async () => {
    const snapshot = await snapshotOf(DEMO_VAULT);
    const values = { ...DEFAULT_PREFERENCES, theme: "dark", agenda_range: "90", agenda_view: "calendar" } as const;
    const prompt = customizationPrompt(snapshot, { kind: "preferences", values });
    expect(prompt.paths).toEqual([".lares/manifest.yaml"]);
    expect(prompt.title).toBe("Save settings to your brain");
    const yaml = /```yaml\n([\s\S]*?)\n```/.exec(prompt.text)?.[1] ?? "";
    const added = parseYamlMapping(yaml);
    if (!added.ok) throw new Error(added.message);
    const files = new Map(await readVaultFiles(new BunVaultReader(DEMO_VAULT)));
    const manifest = files.get(".lares/manifest.yaml" as never) ?? "";
    files.set(".lares/manifest.yaml" as never, `${manifest.trimEnd()}\n${yaml}\n`);
    const changed = buildSnapshot(files);
    expect(changed.issues.filter((i) => i.path === ".lares/manifest.yaml")).toEqual([]);
    expect(vaultPreferences(changed.manifest).preferences).toEqual(values);
    expect(customizationPrompt(snapshot, { kind: "preferences", values: { theme: "dark" } }).title).toBe(
      'Save "Theme" to your brain',
    );
  });

  test("a value outside the schema is a contract error", async () => {
    const files = new Map(await readVaultFiles(new BunVaultReader(DEMO_VAULT)));
    const manifest = files.get(".lares/manifest.yaml" as never) ?? "";
    files.set(".lares/manifest.yaml" as never, `${manifest.trimEnd()}\ndashboard:\n  preferences:\n    theme: neon\n`);
    const issues = buildSnapshot(files).issues.filter((i) => i.path === ".lares/manifest.yaml");
    expect(issues.some((i) => i.severity === "error")).toBe(true);
  });
});

describe("agenda item prompts", () => {
  test("each cites the item's reference and changes at most that record", async () => {
    const snapshot = await snapshotOf(DEMO_VAULT);
    const item = agendaRecords(snapshot).find((i) => i.source.name === "loops" && i.status !== undefined);
    if (item === undefined) throw new Error("no loop in the demo vault");
    const ref = `loops.md:${item.line}`;
    const done = customizationPrompt(snapshot, { kind: "agenda-item", action: "done", item });
    expect(done.paths).toEqual(["loops.md"]);
    expect(done.text).toContain(`Reference: ${ref}`);
    expect(done.text).toContain(`line ${item.line} of \`loops.md\``);
    expect(done.text).toContain("open | waiting | done | dropped");
    const later = customizationPrompt(snapshot, { kind: "agenda-item", action: "postpone", item }, "to next Friday");
    expect(later.text).toContain("> to next Friday");
    expect(later.text).toContain(`Change only its \`${item.source.field}\` field`);
    expect(customizationPrompt(snapshot, { kind: "agenda-item", action: "postpone", item }).text).toContain(
      "ask me for the new date",
    );
    const more = customizationPrompt(snapshot, { kind: "agenda-item", action: "explain", item });
    expect(more.text).toContain("Only read: don't change any file.");
    expect(more.text).toContain(`Reference: ${ref}`);
  });
});

test("view prompts carry the chart guide and the four kinds", async () => {
  const snapshot = await snapshotOf(DEMO_VAULT);
  const prompt = customizationPrompt(snapshot, { kind: "new-view", placement: { area: "car", tab: "Costs" } });
  expect(prompt.text).toContain("placement: { area: car, tab: Costs }");
  expect(prompt.text).toContain("## Choosing a view");
  expect(prompt.text).toContain("Never write hex codes");
  expect(prompt.text).toContain("  - board: { group: <field>");
  const edit = customizationPrompt(snapshot, { kind: "edit-view", view: "career-pipeline" });
  expect(edit.text).toContain("board:");
  expect(edit.text).toContain("## Making a chart read well");
});
