/**
 * `lares import` (LARES-050) on throwaway copies of the demo vault: the maintainer's conditions, one by one.
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import * as hookModule from "../template/.lares/app/cli/src/hook.ts";
import { hook } from "../template/.lares/app/cli/src/hook.ts";
import { IMPORT_CHECKS, importCommand, parseImportArgs, writeAtomic } from "../template/.lares/app/cli/src/import.ts";
import { readTurnState } from "../template/.lares/app/cli/src/turn-state.ts";
import { updateTurnState } from "../template/.lares/app/cli/src/turn-update.ts";
import { GIT_ENV, git } from "../template/.lares/app/cli/test/git-vault.ts";
import { DEMO_VAULT, REPO } from "./helpers.ts";

const LEDGER = "areas/finance-ledger/data/transactions.csv";
const STATEMENT = "sources/demo-bank/2026-12-07.csv";
const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});

/** A copy of the demo vault without the December import, so it can be imported again. */
function vault(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lares-import-")));
  temps.push(root);
  const dir = join(root, "vault");
  cpSync(DEMO_VAULT, dir, { recursive: true });
  const text = readFileSync(join(dir, LEDGER), "utf8");
  writeFileSync(
    join(dir, LEDGER),
    text
      .split("\n")
      .filter((l) => !l.includes(`,${STATEMENT}:`))
      .join("\n"),
  );
  const checkpoints = join(dir, "areas/finance-ledger/data/checkpoints.csv");
  writeFileSync(
    checkpoints,
    readFileSync(checkpoints, "utf8")
      .split("\n")
      .filter((l) => !l.includes(STATEMENT))
      .join("\n"),
  );
  return dir;
}

const imp = (dir: string, extra: Partial<Parameters<typeof importCommand>[0]> = {}) =>
  importCommand({ vault: dir, mapping: "demo-bank", file: STATEMENT, write: false, json: false, ...extra });

function addSource(dir: string, name: string, text: string): string {
  const path = `sources/demo-bank/${name}`;
  writeFileSync(join(dir, path), text);
  return path;
}

describe("lares import", () => {
  test("previews first and writes nothing without --write", async () => {
    const dir = vault();
    const before = readFileSync(join(dir, LEDGER), "utf8");
    const r = await imp(dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("6 new rows, 0 duplicates skipped, 0 rows failed");
    expect(r.out).toContain("Run again with --write");
    expect(readFileSync(join(dir, LEDGER), "utf8")).toBe(before);
  });

  test("--write appends once; importing the same statement again adds nothing", async () => {
    const dir = vault();
    const r = await imp(dir, { write: true });
    expect(r.code).toBe(0);
    const after = readFileSync(join(dir, LEDGER), "utf8");
    expect(after.split("\n").filter((l) => l.includes(`,${STATEMENT}:`))).toHaveLength(6);
    const again = await imp(dir, { write: true });
    expect(again.out).toContain("0 new rows, 6 duplicates skipped");
    expect(readFileSync(join(dir, LEDGER), "utf8")).toBe(after);
  });

  test("both full monthly statements are already imported", async () => {
    for (const month of ["2026-10", "2026-11"]) {
      const result = await imp(DEMO_VAULT, { file: `sources/demo-bank/${month}-statement.csv` });
      expect(result.code).toBe(0);
      expect(result.out).toContain("0 new rows, 10 duplicates skipped, 0 rows failed");
    }
  });

  test("a column the import fills must be in the file: it refuses instead of dropping the dedupe key", async () => {
    const dir = vault();
    const path = join(dir, LEDGER);
    // import_key is optional in the schema: without its column the file is readable, but not importable.
    const at = (readFileSync(path, "utf8").split("\n")[0] ?? "").split(",").indexOf("import_key");
    const imported = /,[0-9a-f]{64},/;
    const text = readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => !imported.test(l) && !l.includes('"'))
      .map((l) => (l === "" ? l : l.split(",").toSpliced(at, 1).join(",")))
      .join("\n");
    writeFileSync(path, text);
    for (const write of [false, true]) {
      const r = await imp(dir, { write });
      expect(r.code).toBe(1);
      expect(r.out).toContain("has no column for import_key, which this import fills");
    }
    expect(readFileSync(path, "utf8")).toBe(text);
  });

  test("a ledger from before the period column still imports: the rows fit its own header", async () => {
    const dir = vault();
    const path = join(dir, LEDGER);
    const old = readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => !l.includes(`,${STATEMENT}:`))
      .map((l) => l.replace(/,[^,]*$/, ""))
      .join("\n");
    writeFileSync(path, old);
    const r = await imp(dir, { write: true });
    expect(r.code).toBe(0);
    const after = readFileSync(path, "utf8");
    expect(after.startsWith(old)).toBe(true);
    expect(after.split("\n")[0]).not.toContain("period");
    expect((await imp(dir)).out).toContain("0 new rows, 6 duplicates skipped");
  });

  test("a row that fails stops the whole import, even with --write", async () => {
    const dir = vault();
    const before = readFileSync(join(dir, LEDGER), "utf8");
    const bad = addSource(
      dir,
      "bad.csv",
      "Demo Bank\nx\nDate;Description;Amount;Balance\n01/12/2026;Fine;-1,00;0\n32/12/2026;Bad;-1,00;0\n",
    );
    const r = await imp(dir, { file: bad, write: true });
    expect(r.code).toBe(1);
    expect(r.out).toContain('line 5: date: "32/12/2026" is not a DD/MM/YYYY date');
    expect(r.out).toContain("Nothing was written");
    expect(readFileSync(join(dir, LEDGER), "utf8")).toBe(before);
  });

  test("the input must be inside sources/, links included", async () => {
    const dir = vault();
    writeFileSync(join(dir, "notes.csv"), "x");
    expect((await imp(dir, { file: "notes.csv" })).out).toContain("must be a file inside the vault's sources/");
    const outside = join(dir, "..", "outside.csv");
    writeFileSync(outside, "x");
    symlinkSync(outside, join(dir, "sources/demo-bank/link.csv"));
    expect((await imp(dir, { file: "sources/demo-bank/link.csv" })).out).toContain("must be a file inside");
  });

  test("only a module dataset marked as an import target can be written", async () => {
    const dir = vault();
    const mappings = join(dir, "areas/finance-ledger/mappings");
    const mapping = (name: string, target: string) =>
      writeFileSync(
        join(mappings, `${name}.mapping.yaml`),
        `name: ${name}\ntarget: ${target}\ninput: { encoding: utf-8, delimiter: ";" }\ncolumns:\n  title: { column: Description }\ndedupe: [title]\n`,
      );
    mapping("games", "media-log.games");
    expect((await imp(dir, { mapping: "games" })).out).toContain("is not marked as an import target");
    mapping("events", "events");
    expect((await imp(dir, { mapping: "events" })).out).toContain("is not an installed module's dataset");
    mapping("demo-bank", "finance-ledger.transactions");
    expect((await imp(dir)).out).toContain("Two mappings are named demo-bank");
  });

  test("a secret in a row is refused by the pre-write hook's own check", async () => {
    const dir = vault();
    const iban = "DE44500105175407324931";
    const file = addSource(
      dir,
      "secret.csv",
      `Demo Bank\nx\nDate;Description;Amount;Balance\n01/12/2026;Transfer ${iban};-1,00;0\n`,
    );
    const r = await imp(dir, { file, write: true });
    expect(r.code).toBe(1);
    expect(r.out).toContain("Not written, the write was refused");
    const hookSays = await hook("pre-write", JSON.stringify({ writes: [{ path: LEDGER, content: `x ${iban}\n` }] }), {
      vault: dir,
    });
    const reason = (JSON.parse(hookSays.out) as { reason: string }).reason;
    expect(reason).toContain("Possible secrets");
    expect(r.out).toContain(reason.split("\n")[0] as string);
    expect(readFileSync(join(dir, LEDGER), "utf8")).not.toContain(iban);
  });

  test("the checks are the hook's own functions, not copies", () => {
    expect(IMPORT_CHECKS.writeProblems).toBe(hookModule.writeProblems);
    expect(IMPORT_CHECKS.contractErrors).toBe(hookModule.contractErrors);
  });

  test("a row that would break the contract is refused by the post-write check", async () => {
    const dir = vault();
    // An account that doesn't exist: a foreign-key error only the contract check can see.
    writeFileSync(
      join(dir, "areas/finance-ledger/mappings/ghost.mapping.yaml"),
      readFileSync(join(dir, ".lares/modules/finance-ledger/importers/demo-bank.mapping.yaml"), "utf8")
        .replace("name: demo-bank", "name: ghost")
        .replace("account: ACC-01", "account: ACC-99"),
    );
    const r = await imp(dir, { mapping: "ghost", write: true });
    expect(r.code).toBe(1);
    expect(r.out).toContain("dataset.foreign-key-violation");
  });

  test("an interrupted write leaves the ledger whole and no temporary file", () => {
    const dir = vault();
    const path = join(dir, LEDGER);
    const before = readFileSync(path, "utf8");
    const failing = {
      writeFileSync: (p: string, t: string) => writeFileSync(p, t),
      renameSync: () => {
        throw new Error("disk full");
      },
      rmSync: (p: string, o: { force: true }) => rmSync(p, o),
    };
    expect(() => writeAtomic(path, `${before}extra\n`, failing)).toThrow("disk full");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(readdirSync(join(dir, "areas/finance-ledger/data")).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  test("windows-1252 exports are decoded as declared", async () => {
    const dir = vault();
    writeFileSync(
      join(dir, "areas/finance-ledger/mappings/latin.mapping.yaml"),
      readFileSync(join(dir, ".lares/modules/finance-ledger/importers/demo-bank.mapping.yaml"), "utf8")
        .replace("name: demo-bank", "name: latin")
        .replace("encoding: utf-8", "encoding: windows-1252"),
    );
    const bytes = Buffer.concat([
      Buffer.from("Demo Bank\nx\nDate;Description;Amount;Balance\n01/12/2026;Caf"),
      Buffer.from([0xe9]),
      Buffer.from(";-2,00;0\n"),
    ]);
    writeFileSync(join(dir, "sources/demo-bank/latin.csv"), bytes);
    const r = await imp(dir, { mapping: "latin", file: "sources/demo-bank/latin.csv" });
    expect(r.out).toContain("Café");
    const utf8 = await imp(dir, { file: "sources/demo-bank/latin.csv" });
    expect(utf8.out).toContain("not valid utf-8 text");
  });

  test("the turn-end commit records the import in a Lares-Import trailer", async () => {
    const dir = vault();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "demo");
    const r = await imp(dir, { write: true });
    expect(r.code).toBe(0);
    const sha = /sha256 ([0-9a-f]{64})/.exec(r.out)?.[1];
    expect(readTurnState(dir).imports).toEqual([{ mapping: "demo-bank", sha256: sha as string }]);
    const end = await hook("turn-end", JSON.stringify({ agent: "claude-code" }), { vault: dir });
    expect(JSON.parse(end.out).decision).toBe("done");
    const body = Bun.spawnSync(["git", "log", "-1", "--format=%B"], { cwd: dir, env: { ...process.env, ...GIT_ENV } })
      .stdout.toString()
      .trim();
    expect(body).toBe(`lares: update ${LEDGER}\n\nLares-Agent: claude-code\nLares-Import: demo-bank ${sha}`);
    expect(readTurnState(dir).imports).toEqual([]);
  }, 30_000);

  test("with several agent sessions active, an import needs --session and writes nothing without it", async () => {
    const dir = vault();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "demo");
    await updateTurnState(dir, "sess-a", (s) => s);
    await updateTurnState(dir, "sess-b", (s) => s);
    const before = readFileSync(join(dir, LEDGER), "utf8");
    const refused = await imp(dir, { write: true, env: {} });
    expect(refused.code).toBe(2);
    expect(refused.out).toContain("Pass --session");
    expect(readFileSync(join(dir, LEDGER), "utf8")).toBe(before);

    const done = await imp(dir, { write: true, session: "sess-b", env: {} });
    expect(done.code).toBe(0);
    const sha = /sha256 ([0-9a-f]{64})/.exec(done.out)?.[1];
    expect(readTurnState(dir, "sess-b").imports).toEqual([{ mapping: "demo-bank", sha256: sha as string }]);
    expect(readTurnState(dir, "sess-b").paths).toEqual([LEDGER]);
    expect(readTurnState(dir, "sess-a").paths).toEqual([]);
    // The other session's turn-end does not commit the import; its owner's does, with the trailer.
    await hook("turn-end", JSON.stringify({ agent: "codex", session: "sess-a" }), { vault: dir });
    expect(git(dir, "log", "--format=%s").trim()).toBe("demo");
    await hook("turn-end", JSON.stringify({ agent: "codex", session: "sess-b" }), { vault: dir });
    expect(git(dir, "log", "-1", "--format=%B")).toContain(`Lares-Import: demo-bank ${sha}`);
    expect(readTurnState(dir, "sess-b").imports).toEqual([]);
  }, 30_000);

  test("the command line takes --session, as the refusal and the help say", async () => {
    const dir = vault();
    await updateTurnState(dir, "sess-a", (s) => s);
    await updateTurnState(dir, "sess-b", (s) => s);
    const main = join(REPO, "template/.lares/app/cli/src/main.ts");
    const { LARES_SESSION: _, ...env } = process.env;
    const run = (...args: string[]) => {
      const r = Bun.spawnSync(["bun", main, "import", "demo-bank", STATEMENT, "--write", "--vault", dir, ...args], {
        env,
      });
      return { code: r.exitCode, out: `${r.stdout}${r.stderr}` };
    };
    const refused = run();
    expect(refused.code).toBe(2);
    expect(refused.out).toContain("Pass --session <id>");
    const done = run("--session", "sess-b");
    expect(done.out).toContain("Appended 6 rows");
    expect(done.code).toBe(0);
    expect(readTurnState(dir, "sess-b").paths).toEqual([LEDGER]);
    expect(readTurnState(dir, "sess-a").paths).toEqual([]);
  }, 30_000);

  test("--session takes an id in either form, and refuses to go without one", () => {
    const parse = (...args: string[]) => parseImportArgs(["demo-bank", "x.csv", ...args], "/vault");
    expect(parse("--session", "s1", "--write")).toMatchObject({ session: "s1", write: true });
    expect(parse("--session=s2")).toMatchObject({ session: "s2" });
    expect(parse()).not.toHaveProperty("session");
    for (const args of [["--session"], ["--session", "--write"], ["--session", " "]]) {
      expect(parse(...args)).toEqual({ error: "--session needs an id" });
    }
    expect(parse("--session=")).toEqual({ error: "Unknown option: --session=" });
  });

  test("an import by itself attributes to the vault's only active session, or LARES_SESSION", async () => {
    const dir = vault();
    await updateTurnState(dir, "sess-a", (s) => s);
    const only = await imp(dir, { write: true, env: {} });
    expect(only.code).toBe(0);
    expect(readTurnState(dir, "sess-a").paths).toEqual([LEDGER]);
    expect(readTurnState(dir).paths).toEqual([]);
  }, 30_000);

  test("six imports run at the same time keep all six statements' rows (one lock per vault)", async () => {
    const dir = vault();
    const names = Array.from({ length: 6 }, (_, i) => `ParallelBatch${i}`);
    const files = names.map((name) =>
      addSource(dir, `${name}.csv`, `Demo Bank\nx\nDate;Description;Amount;Balance\n08/12/2026;${name};-1,00;0\n`),
    );
    const main = join(REPO, "template/.lares/app/cli/src/main.ts");
    const runs = files.map((file) =>
      Bun.spawn(["bun", main, "import", "demo-bank", file, "--write", "--json", "--vault", dir], {
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const results = await Promise.all(
      runs.map(async (p) => ({ code: await p.exited, out: await new Response(p.stdout).text() })),
    );
    for (const r of results) {
      expect(r.code).toBe(0);
      expect(JSON.parse(r.out).written).toBe(true);
    }
    const ledger = readFileSync(join(dir, LEDGER), "utf8");
    expect(names.filter((n) => ledger.includes(n))).toEqual(names);
    expect(readTurnState(dir).imports).toHaveLength(6);
    expect(readdirSync(join(dir, ".lares/state")).filter((f) => f.endsWith(".lock"))).toEqual([]);
  }, 60_000);

  test("a session lock left behind stops the import before it writes, and a retry still finds the rows new", async () => {
    // Issue #19: the rows were written, then "Nothing was written", and a retry said there was nothing new.
    const dir = vault();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "demo");
    const before = readFileSync(join(dir, LEDGER), "utf8");
    const lock = `${Bun.spawnSync(["true"]).pid}\n${hostname()}\n2026-12-01T09:00:00.000Z\n`;
    mkdirSync(join(dir, ".lares/state"), { recursive: true });
    writeFileSync(join(dir, ".lares/state/turn-sess-a.lock"), lock);
    const refused = await imp(dir, { write: true, session: "sess-a", env: {} });
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("Nothing was written");
    expect(refused.out).toContain("turn-sess-a.lock");
    expect(readFileSync(join(dir, LEDGER), "utf8")).toBe(before);
    expect(readFileSync(join(dir, ".lares/state/turn-sess-a.lock"), "utf8")).toBe(lock);
    const retry = await imp(dir, { write: false, session: "sess-a", env: {} });
    expect(retry.out).toContain("6 new rows");
  }, 30_000);

  test("a record that fails after the write says the rows are there, not that nothing was written", async () => {
    const dir = vault();
    // The state folder can't take the record: a file where the sessions folder should be.
    mkdirSync(join(dir, ".lares/state"), { recursive: true });
    writeFileSync(join(dir, ".lares/state/sessions"), "not a folder");
    const r = await imp(dir, { write: true, session: "sess-a", env: {} });
    expect(r.code).toBe(1);
    expect(r.out).toContain("Appended 6 rows");
    expect(r.out).toContain("could not be recorded");
    expect(r.out).toContain("Do not run the import again");
  }, 30_000);

  test("uncommitted changes the owner made to the ledger are not committed as the import", async () => {
    // Issue #8, for imports: the turn-end commit would take the owner's draft together with the new rows.
    const dir = vault();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "demo");
    writeFileSync(join(dir, LEDGER), readFileSync(join(dir, LEDGER), "utf8").replace("\n", "\r\n"));
    const done = await imp(dir, { write: true, session: "sess-a", env: {} });
    expect(done.code).toBe(0);
    expect(readTurnState(dir, "sess-a").before).toEqual([LEDGER]);
    const end = JSON.parse(
      (await hook("turn-end", JSON.stringify({ agent: "codex", session: "sess-a" }), { vault: dir })).out,
    );
    expect(end.reason).toContain(`${LEDGER} already had uncommitted changes`);
    expect(git(dir, "log", "--format=%s").trim()).toBe("demo");
  }, 30_000);

  test("six imports started together against a lock whose holder is gone all stop, and nothing is written", async () => {
    const dir = vault();
    const before = readFileSync(join(dir, LEDGER), "utf8");
    mkdirSync(join(dir, ".lares/state"), { recursive: true });
    const lock = `${Bun.spawnSync(["true"]).pid}\n${hostname()}\n2026-12-01T09:00:00.000Z\n`;
    writeFileSync(join(dir, ".lares/state/import.lock"), lock);
    const files = Array.from({ length: 6 }, (_, i) =>
      addSource(dir, `Dead${i}.csv`, `Demo Bank\nx\nDate;Description;Amount;Balance\n08/12/2026;Dead${i};-1,00;0\n`),
    );
    const main = join(REPO, "template/.lares/app/cli/src/main.ts");
    const runs = files.map((file) =>
      Bun.spawn(["bun", main, "import", "demo-bank", file, "--write", "--json", "--vault", dir], {
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const results = await Promise.all(
      runs.map(async (p) => ({
        code: await p.exited,
        out: `${await new Response(p.stdout).text()}${await new Response(p.stderr).text()}`,
      })),
    );
    for (const r of results) {
      expect(r.code).toBe(1);
      expect(r.out).toContain("stopped before finishing");
    }
    expect(readFileSync(join(dir, LEDGER), "utf8")).toBe(before);
    expect(readFileSync(join(dir, ".lares/state/import.lock"), "utf8")).toBe(lock);
  }, 60_000);
});
