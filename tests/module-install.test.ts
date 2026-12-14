/** Installs the upstream modules/ packages with core's planner (upstream-only: reads modules/ and demo-vault/). */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { buildSnapshot, planModuleInstall, type VaultPath, vaultPath } from "../template/.lares/app/core/src/index.ts";
import { DEMO_VAULT, REPO, readTree } from "./helpers.ts";

const MODULE_SCHEMA = await Bun.file(join(REPO, "template/.lares/schemas/framework/module.schema.json")).json();

async function packageFiles(name: string): Promise<Map<string, string>> {
  return new Map([...(await readTree(join(REPO, "modules", name)))].map(([p, t]) => [p as string, t]));
}

test("media-log installs into the demo vault's exact framework files (area AGENTS.md included); its data is kept", async () => {
  const demo = await readTree(DEMO_VAULT);
  const result = planModuleInstall(await packageFiles("media-log"), MODULE_SCHEMA, new Set(demo.keys()));
  if (!result.ok) throw new Error(result.problems.join("\n"));
  const framework = result.plan.files.filter((f) => f.kind === "framework");
  expect(framework.map((f) => f.path).sort()).toEqual([
    ".lares/modules/media-log/README.md",
    ".lares/modules/media-log/module.yaml",
    ".lares/schemas/datasets/media-log.games.resource.json",
    ".lares/schemas/datasets/media-log.platforms.resource.json",
    "areas/media-log/AGENTS.md",
  ] as never);
  for (const f of framework) expect(demo.get(f.path)).toBe(f.text);
  expect(result.plan.files.filter((f) => f.kind === "scaffold")).toEqual([]);
  expect([...result.plan.kept].sort()).toEqual([
    "areas/media-log/data/games.csv",
    "areas/media-log/data/platforms.csv",
    "areas/media-log/status.md",
  ] as never);
  expect(result.plan.manifestEntry).toEqual({ name: "media-log", version: "0.1.0", source: "upstream" });
});

test("installing media-log into an empty template vault gives a doctor-clean vault", async () => {
  const vault = new Map<VaultPath, string>(await readTree(join(REPO, "template/vault")));
  for (const [p, t] of await readTree(join(REPO, "template/.lares/schemas")))
    vault.set(vaultPath(`.lares/schemas/${p}`), t);
  vault.set(
    vaultPath(".lares/manifest.yaml"),
    "lares: 0.0.0\nbun: 1.4.4\nvault:\n  name: fresh\n  timezone: UTC\nmodules:\n  - name: media-log\n    version: 0.1.0\n    source: upstream\n",
  );
  const result = planModuleInstall(await packageFiles("media-log"), MODULE_SCHEMA, new Set(vault.keys()), "upstream", {
    "install-date": "2026-12-07",
  });
  if (!result.ok) throw new Error(result.problems.join("\n"));
  for (const f of result.plan.files) vault.set(f.path, f.text);
  expect(vault.get(vaultPath("areas/media-log/status.md"))).toContain("updated: 2026-12-07");
  expect(result.plan.files.filter((f) => f.kind === "scaffold").length).toBe(3);
  expect(buildSnapshot(vault).issues).toEqual([]);
});
