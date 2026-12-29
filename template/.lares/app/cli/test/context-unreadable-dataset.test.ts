import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { contextCommand } from "../src/context.ts";
import { tempVault, write } from "./git-vault.ts";

let vault: ReturnType<typeof tempVault>;

const resource = (name: string, path: string) =>
  JSON.stringify({
    name,
    path,
    schema: {
      fields: [
        { name: "id", type: "string" },
        { name: "what", type: "string" },
      ],
      primaryKey: "id",
    },
  });

beforeAll(() => {
  vault = tempVault({ git: false });
  const { dir } = vault;
  write(dir, "knowledge/note.md", "# Note\nThe lantern is lit.\n");
  write(dir, ".lares/schemas/datasets/jobs.resource.json", resource("jobs", "areas/car/data/jobs.csv"));
  write(dir, "areas/car/data/jobs.csv", "id,whatt,SECRET-COLUMN\nJ-1,lantern SECRET-CELL,x\n");
  write(dir, ".lares/schemas/datasets/vault-jobs.resource.json", resource("vault-jobs", "areas/car/private/jobs.csv"));
  write(dir, "areas/car/private/jobs.csv", "id,SECRET-HEADER\nJ-2,x\n");
});

afterAll(() => vault.cleanup());

interface Output {
  total: number;
  matches: { path: string }[];
  unreadable?: { path: string; reason: string }[];
}

describe("lares context with a dataset whose header does not match", () => {
  test("names it next to results, never its cells, column names or a hidden path", async () => {
    const json = JSON.parse((await contextCommand(vault.dir, "lantern", true)).out) as Output;
    expect(json.matches.map((m) => m.path)).toEqual(["knowledge/note.md"]);
    expect(json.unreadable).toEqual([{ path: "areas/car/data/jobs.csv", reason: "header-mismatch" }]);
    for (const asJson of [false, true]) {
      const { out } = await contextCommand(vault.dir, "lantern", asJson);
      expect(out).toContain("areas/car/data/jobs.csv");
      expect(out).not.toContain("SECRET");
      expect(out).not.toContain("private/jobs.csv");
    }
  });

  test("zero matches still says the search was incomplete", async () => {
    const json = JSON.parse((await contextCommand(vault.dir, "absent-word", true)).out) as Output;
    expect(json.total).toBe(0);
    expect(json.unreadable).toHaveLength(1);
    const text = (await contextCommand(vault.dir, "absent-word", false)).out;
    expect(text).toContain("1 dataset unreadable (header does not match its schema) and not searched");
    expect(text).toContain("areas/car/data/jobs.csv");
  });

  test("a vault without one keeps the output it had", async () => {
    const clean = tempVault({ git: false });
    try {
      write(clean.dir, "knowledge/note.md", "# Note\nThe lantern is lit.\n");
      const out = (await contextCommand(clean.dir, "lantern", true)).out;
      expect(Object.keys(JSON.parse(out))).toEqual(["total", "matches", "issues", "notice"]);
      expect((await contextCommand(clean.dir, "lantern", false)).out).not.toContain("unreadable");
    } finally {
      clean.cleanup();
    }
  });
});
