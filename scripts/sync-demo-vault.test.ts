import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findProblems, sync } from "./sync-demo-vault.ts";

let root: string;
let template: string;
let demo: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lares-sync-"));
  template = join(root, "template");
  demo = join(root, "demo");
  await Bun.write(join(template, "schemas/types/a.json"), "{}\n");
  await Bun.write(join(template, "app/core/index.ts"), "export {};\n");
  await Bun.write(join(demo, "schemas/datasets/local.json"), "{}\n");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test("sync copies framework files except app/ and keeps vault-local files", async () => {
  await sync(template, demo);
  expect(await findProblems(template, demo)).toEqual([]);
  expect(await Bun.file(join(demo, "schemas/types/a.json")).exists()).toBe(true);
  expect(await Bun.file(join(demo, "app/core/index.ts")).exists()).toBe(false);
  expect(await Bun.file(join(demo, "schemas/datasets/local.json")).exists()).toBe(true);
});

test("check reports drift and orphans, and sync repairs them", async () => {
  await sync(template, demo);
  await Bun.write(join(demo, "schemas/types/a.json"), '{"edited":true}\n');
  await rm(join(template, "schemas/types/a.json"));
  await Bun.write(join(template, "schemas/types/b.json"), "{}\n");
  const problems = (await findProblems(template, demo)).map((p) => `${p.problem}:${p.path}`);
  expect(problems).toEqual([
    "missing:schemas/types/b.json",
    "orphan:schemas/types/a.json",
    "list-outdated:synced-from-template.txt",
  ]);
  await sync(template, demo);
  expect(await findProblems(template, demo)).toEqual([]);
  expect(await Bun.file(join(demo, "schemas/types/a.json")).exists()).toBe(false);
});
