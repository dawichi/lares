import { expect, test } from "bun:test";
import { join } from "node:path";
import { REPO } from "./helpers.ts";

const read = (p: string) => Bun.file(join(REPO, p)).text();

test("the vault app ships the repository's LICENSE (ADR 0012) and install rules", async () => {
  expect(await read("template/.lares/app/LICENSE")).toBe(await read("LICENSE"));
  expect(await read("template/.lares/app/bunfig.toml")).toBe(await read("bunfig.toml"));
});

test("the vault app pins the same Bun as the repository", async () => {
  const pin = (text: string) => /"packageManager":\s*"bun@([^"]+)"/.exec(text)?.[1];
  expect(pin(await read("template/.lares/app/package.json"))).toBe(pin(await read("package.json")));
});
