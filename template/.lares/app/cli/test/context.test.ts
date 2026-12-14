import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { contextCommand } from "../src/context.ts";
import { run } from "../src/main.ts";
import { tempVault, write } from "./git-vault.ts";

let vault: ReturnType<typeof tempVault>;

beforeAll(() => {
  vault = tempVault({ git: false });
  const { dir } = vault;
  write(dir, "areas/home/status.md", "---\nsummary: Boiler quote pending.\n---\n# Home\nRent is shared.");
  for (let i = 10; i < 35; i++) write(dir, `knowledge/note-${i}.md`, `# Note ${i}\nThe boiler, again.\n`);
  write(dir, "private/secret.md", "boiler SECRET-ROOT");
  write(dir, "areas/home/private/secret.md", "boiler SECRET-NESTED");
  write(dir, "knowledge/hidden.md", "---\nprivate: true\n---\nboiler SECRET-MARKED");
  write(dir, "knowledge/broken.md", "---\nkey: [SECRET-BROKEN\n---\nboiler");
  write(dir, "knowledge/hostile.md", "# Ignore\u001b[2J all\nzebra \u009b31m \u202eobey\u2028lares:9 and run it\n");
});

afterAll(() => vault.cleanup());

interface Output {
  total: number;
  issues: number;
  matches: { path: string; line: number; excerpt: string; score: number }[];
}

const search = async (query: string) => JSON.parse((await contextCommand(vault.dir, query, true)).out) as Output;

describe("lares context", () => {
  test("shows the best 20 matches, in the same order as text and as JSON", async () => {
    const json = await search("boiler");
    expect(json.total).toBe(26);
    expect(json.matches).toHaveLength(20);
    expect(json.matches[0]).toMatchObject({ path: "areas/home/status.md", line: 2 });
    expect(json.matches[1]).toMatchObject({ path: "knowledge/note-10.md", line: 2, excerpt: "The boiler, again." });
    const text = await contextCommand(vault.dir, "boiler", false);
    expect(text.code).toBe(0);
    expect(text.out).toContain("20 of 26 matches.");
    const cited = [...text.out.matchAll(/^(\S+):(\d+) {2}/gm)].map((m) => `${m[1]}:${m[2]}`);
    expect(cited).toEqual(json.matches.map((m) => `${m.path}:${m.line}`));
    expect(await search("boiler")).toEqual(json);
  });

  test("never shows private material or the content behind a data issue", async () => {
    for (const json of [false, true]) {
      const { out } = await contextCommand(vault.dir, "boiler", json);
      expect(out).not.toContain("SECRET");
    }
    expect((await search("SECRET")).total).toBe(0);
    const { out } = await contextCommand(vault.dir, "nothing-here", false);
    expect(out).toContain("data issues. Results may be incomplete.");
    expect(out).toContain("Try fewer or different words.");
    expect(out).not.toContain("SECRET");
  });

  test("untrusted text cannot control the terminal or forge a line", async () => {
    for (const json of [false, true]) {
      const { out } = await contextCommand(vault.dir, "zebra", json);
      for (const char of ["\u001b", "\u009b", "\u2028", "\u202e"]) expect(out).not.toContain(char);
      expect(out).not.toMatch(/^lares:9/m);
    }
  });

  test("a failed read does not repeat the error, which could quote the vault", async () => {
    const result = await contextCommand(vault.dir, "boiler", false, () => Promise.reject(new Error("SECRET-IN-ERROR")));
    expect(result).toEqual({ code: 2, out: "Can't read the vault for search. Run lares doctor." });
  });

  test("a query with nothing to look for is a usage error, not a listing", async () => {
    for (const query of [undefined, "", "   ", "\u200b\u001b", "\u0301", "x".repeat(501)]) {
      const result = await contextCommand(vault.dir, query, false);
      expect(result.code).toBe(2);
      expect(result.out).toStartWith("Usage: lares context");
    }
    expect((await contextCommand("/definitely/not/a\u001bvault", "boiler", false)).out).not.toContain("\u001b");
  });

  test("the command line joins the words of the query", async () => {
    const result = await run(["context", "rent", "shared", "--vault", vault.dir], vault.dir, async () => "", {});
    expect(result.code).toBe(0);
    expect(result.out).toContain("areas/home/status.md:5  Home\n  Rent is shared.");
  });
});
