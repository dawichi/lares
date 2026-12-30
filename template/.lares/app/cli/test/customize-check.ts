/** Shared checks for customization prompts: every path a prompt names passes the real pre-write hook. */
import {
  agendaRecords,
  buildSnapshot,
  type CustomizationPrompt,
  customizationPrompt,
  DEFAULT_PREFERENCES,
  namedPaths,
  readVaultFiles,
  type VaultSnapshot,
  viewRecords,
} from "@lares/core";
import { BunVaultReader } from "../src/fs-reader.ts";
import { hook } from "../src/hook.ts";

export async function snapshotOf(dir: string): Promise<VaultSnapshot> {
  return buildSnapshot(await readVaultFiles(new BunVaultReader(dir)));
}

export async function allowed(vault: string, path: string): Promise<{ ok: boolean; reason: string }> {
  const result = await hook("pre-write", JSON.stringify({ writes: [{ path, content: "" }] }), { vault });
  const decision = JSON.parse(result.out) as { decision: string; reason?: string };
  return { ok: decision.decision === "allow", reason: decision.reason ?? "" };
}

export function everyPrompt(snapshot: VaultSnapshot, want: string): CustomizationPrompt[] {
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

export async function checkVault(vault: string): Promise<string[]> {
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
