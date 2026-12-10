import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/**
 * Guards the architecture rules enforced by Biome (ADR 0007, Q-012). Biome overrides replace
 * rule options per file, so a config edit can silently drop a ban; these cases catch that.
 */
const REPO = fileURLToPath(new URL("../", import.meta.url));

/** Writes a short-lived probe file at the given path, lints it, and always removes it. */
async function lintBlocks(path: string, code: string): Promise<boolean> {
  const probe = path.replace(/\.ts$/, `.__lint_probe_${process.pid}.ts`);
  await Bun.write(REPO + probe, code);
  try {
    const proc = Bun.spawn(["bunx", "biome", "lint", probe], { cwd: REPO, stdout: "pipe", stderr: "pipe" });
    const output = (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text());
    await proc.exited;
    return output.includes("noRestrictedImports");
  } finally {
    await rm(REPO + probe, { force: true });
  }
}

const CORE = "template/.lares/app/core/src/probe.ts";
const CLI = "template/.lares/app/cli/src/probe.ts";

test.each([
  [CORE, 'import { readFileSync } from "node:fs";\nexport const x = readFileSync;\n', true],
  [CORE, 'import { readFile } from "node:fs/promises";\nexport const x = readFile;\n', true],
  [CORE, 'import { file } from "bun";\nexport const x = file;\n', true],
  [CORE, 'import { invoke } from "@tauri-apps/api/core";\nexport const x = invoke;\n', true],
  [CORE, 'import { Validator } from "@cfworker/json-schema";\nexport const x = Validator;\n', true],
  [CLI, 'import { Validator } from "@cfworker/json-schema";\nexport const x = Validator;\n', true],
  [CLI, 'import { readFileSync } from "node:fs";\nexport const x = readFileSync;\n', false],
] as const)("%s: %s → blocked=%p", async (path, code, blocked) => {
  expect(await lintBlocks(path, code)).toBe(blocked);
});

test("the validator wrapper itself may import the library", async () => {
  const proc = Bun.spawn(["bunx", "biome", "lint", "template/.lares/app/core/src/json-schema.ts"], {
    cwd: REPO,
    stdout: "pipe",
    stderr: "pipe",
  });
  const output = (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text());
  expect(await proc.exited).toBe(0);
  expect(output).not.toContain("noRestrictedImports");
});
