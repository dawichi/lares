/**
 * Customization prompts (LARES-044): every vault path a generated prompt names must be one the pre-write hook lets
 * an agent write, so an agent following the prompt is never sent where it would be blocked. Checked with the real
 * hook, on the demo vault and on a vault with no views.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  agendaRecords,
  buildSnapshot,
  type CustomizationPrompt,
  customizationPrompt,
  DEFAULT_PREFERENCES,
  namedPaths,
  parseYamlMapping,
  readVaultFiles,
  type VaultSnapshot,
  vaultPreferences,
  viewRecords,
} from "@lares/core";
import { BunVaultReader } from "../src/fs-reader.ts";
import { hook } from "../src/hook.ts";
import { fullVault } from "./git-vault.ts";

const DEMO = join(import.meta.dir, "../../../../../demo-vault");
const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const c of cleanups) c();
});

async function snapshotOf(dir: string): Promise<VaultSnapshot> {
  return buildSnapshot(await readVaultFiles(new BunVaultReader(dir)));
}

async function allowed(vault: string, path: string): Promise<{ ok: boolean; reason: string }> {
  const result = await hook("pre-write", JSON.stringify({ writes: [{ path, content: "" }] }), { vault });
  const decision = JSON.parse(result.out) as { decision: string; reason?: string };
  return { ok: decision.decision === "allow", reason: decision.reason ?? "" };
}

function everyPrompt(snapshot: VaultSnapshot, want: string): CustomizationPrompt[] {
  const areas = [
    ...new Set(snapshot.files.filter((f) => /^areas\/[^/]+\/status\.md$/.test(f)).map((f) => f.split("/")[1] ?? "")),
  ];
  return [
    customizationPrompt(snapshot, { kind: "new-view", placement: "page" }, want),
    ...areas.map((area) => customizationPrompt(snapshot, { kind: "new-view", placement: { area } }, want)),
    ...snapshot.views.map((v) => customizationPrompt(snapshot, { kind: "edit-view", view: v.name }, want)),
    customizationPrompt(snapshot, { kind: "agenda-source" }, want),
    customizationPrompt(snapshot, { kind: "preferences", values: DEFAULT_PREFERENCES }, want),
    customizationPrompt(snapshot, { kind: "preferences", values: { theme: "dark" } }, want),
    ...snapshot.views
      .filter((v) => v.kind === "table" || v.kind === "board")
      .flatMap((v) =>
        viewRecords(v, snapshot)
          .slice(0, 2)
          .map((r) =>
            customizationPrompt(
              snapshot,
              { kind: "record", path: r.path, line: r.line, title: v.title, view: v.title },
              want,
            ),
          ),
      ),
    customizationPrompt(snapshot, { kind: "new-view", placement: { area: "car", tab: "Costs" } }, want),
    ...agendaRecords(snapshot).flatMap((item) =>
      (["done", "postpone", "explain"] as const).map((action) =>
        customizationPrompt(snapshot, { kind: "agenda-item", action, item }, want),
      ),
    ),
  ];
}

async function checkVault(vault: string): Promise<string[]> {
  const snapshot = await snapshotOf(vault);
  const failures: string[] = [];
  for (const want of ["", "Show what I spent per month on games."]) {
    for (const prompt of everyPrompt(snapshot, want)) {
      const named = namedPaths(prompt.text);
      for (const path of named) {
        if (!prompt.paths.includes(path)) failures.push(`${prompt.title}: names ${path} without listing it`);
      }
      for (const path of prompt.paths) {
        // namedPaths finds paths with a folder; a root file (loops.md) is checked by its backticked name.
        if (!named.includes(path) && !prompt.text.includes(`\`${path}\``))
          failures.push(`${prompt.title}: lists ${path} without naming it in backticks`);
        const verdict = await allowed(vault, path);
        if (!verdict.ok) failures.push(`${prompt.title}: ${path} is denied by pre-write: ${verdict.reason}`);
      }
      if (prompt.text.includes(".lares/app") || prompt.text.includes("CUSTOM.md")) {
        failures.push(`${prompt.title}: mentions the dashboard's code`);
      }
      if (!prompt.text.includes("tell me so plainly and stop")) failures.push(`${prompt.title}: no stop instruction`);
    }
  }
  return failures;
}

describe("customization prompts only name paths the pre-write hook allows", () => {
  test("the check itself rejects a denied path", async () => {
    expect((await allowed(DEMO, ".lares/app/desktop/ui/src/App.tsx")).ok).toBe(false);
    expect((await allowed(DEMO, "sources/media-log/x.csv")).ok).toBe(false);
    expect((await allowed(DEMO, ".lares/views/x.view.yaml")).ok).toBe(true);
  });

  test("demo vault: every prompt, with and without a request", async () => {
    const snapshot = await snapshotOf(DEMO);
    expect(snapshot.views.length).toBeGreaterThan(0);
    expect(everyPrompt(snapshot, "").length).toBeGreaterThan(3);
    expect(await checkVault(DEMO)).toEqual([]);
  }, 30_000);

  test("a vault with no views gets a generated example", async () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    const snapshot = await snapshotOf(v.dir);
    expect(snapshot.views).toEqual([]);
    expect(customizationPrompt(snapshot, { kind: "new-view", placement: "page" }).text).toContain("An example:");
    expect(await checkVault(v.dir)).toEqual([]);
  }, 30_000);
});

describe("prompt content", () => {
  test("a new view names the vault's real sources and fields, and the request", async () => {
    const snapshot = await snapshotOf(DEMO);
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
    const snapshot = await snapshotOf(DEMO);
    const prompt = customizationPrompt(snapshot, { kind: "edit-view", view: "games-by-status" });
    expect(prompt.paths).toEqual([".lares/views/games-by-status.view.yaml"]);
    expect(prompt.text).toContain("Edit only `.lares/views/games-by-status.view.yaml`");
    expect(prompt.text).toContain("title: Games by status");
  });

  test("a date source lists the schemas with date fields and which are on the agenda", async () => {
    const snapshot = await snapshotOf(DEMO);
    const prompt = customizationPrompt(snapshot, { kind: "agenda-source" });
    expect(prompt.paths).toContain(".lares/schemas/registries/loops.schema.json");
    expect(prompt.text).toMatch(/registry loops .*review \(on the agenda\)/);
  });
});

describe("preferences prompt", () => {
  test("the YAML it asks for is valid in the manifest and reads back as the same preferences", async () => {
    const snapshot = await snapshotOf(DEMO);
    const values = { ...DEFAULT_PREFERENCES, theme: "dark", agenda_range: "90", agenda_view: "calendar" } as const;
    const prompt = customizationPrompt(snapshot, { kind: "preferences", values });
    expect(prompt.paths).toEqual([".lares/manifest.yaml"]);
    expect(prompt.title).toBe("Save settings to your brain");
    const yaml = /```yaml\n([\s\S]*?)\n```/.exec(prompt.text)?.[1] ?? "";
    const added = parseYamlMapping(yaml);
    if (!added.ok) throw new Error(added.message);
    const files = new Map(await readVaultFiles(new BunVaultReader(DEMO)));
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
    const files = new Map(await readVaultFiles(new BunVaultReader(DEMO)));
    const manifest = files.get(".lares/manifest.yaml" as never) ?? "";
    files.set(".lares/manifest.yaml" as never, `${manifest.trimEnd()}\ndashboard:\n  preferences:\n    theme: neon\n`);
    const issues = buildSnapshot(files).issues.filter((i) => i.path === ".lares/manifest.yaml");
    expect(issues.some((i) => i.severity === "error")).toBe(true);
  });
});

describe("agenda item prompts", () => {
  test("each cites the item's reference and changes at most that record", async () => {
    const snapshot = await snapshotOf(DEMO);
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
  const snapshot = await snapshotOf(DEMO);
  const prompt = customizationPrompt(snapshot, { kind: "new-view", placement: { area: "car", tab: "Costs" } });
  expect(prompt.text).toContain("placement: { area: car, tab: Costs }");
  expect(prompt.text).toContain("## Choosing a view");
  expect(prompt.text).toContain("Never write hex codes");
  expect(prompt.text).toContain("  - board: { group: <field>");
  const edit = customizationPrompt(snapshot, { kind: "edit-view", view: "career-pipeline" });
  expect(edit.text).toContain("board:");
  expect(edit.text).toContain("## Making a chart read well");
});
