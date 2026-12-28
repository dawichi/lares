/**
 * `lares file`: filing one new document out of `sources/_drop/` never replaces, loses or rewrites anything, and an
 * agent session's turn-end commits exactly the new file (plus the drop copy's removal when Git tracked it).
 * Fixtures are invented; every vault is a temporary Git repository.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { changedSources } from "@lares/core";
import { checkPaths, type FileArgs, type FileOps, fileCommand, NODE_FILE_OPS, parseFileArgs } from "../src/file.ts";
import { type HookDecision, hook } from "../src/hook.ts";
import { run } from "../src/main.ts";
import { type Runner, runProcess } from "../src/process.ts";
import { readTurnState } from "../src/turn-state.ts";
import { updateTurnState } from "../src/turn-update.ts";
import { git, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const NOW = Date.UTC(2026, 11, 20, 9, 0, 0);
const DAY = 24 * 3_600_000;
const RECEIPT = "%PDF-1.4\nFictional receipt: Northwind Hardware, order 0042, total 12.50\n%%EOF\n";

/** A committed vault with the template's drop folder and one filed original. */
function vault(): string {
  const v = tempVault();
  cleanups.push(v.cleanup);
  write(v.dir, "sources/_drop/.gitkeep", "");
  write(v.dir, "sources/home/bills/2026-11-water.pdf", "%PDF-1.4\nFictional water bill\n%%EOF\n");
  write(v.dir, "notes/home.md", "# Home\n");
  git(v.dir, "add", "-A");
  git(v.dir, "commit", "-q", "-m", "init");
  return v.dir;
}

/** An agent session as its adapter starts it: the session-start hook registers it as active. */
async function startSession(dir: string, session: string): Promise<void> {
  const result = await hook("session-start", JSON.stringify({ agent: "claude-code", session }), {
    vault: dir,
    now: () => NOW,
  });
  expect(result.code).toBe(0);
}

async function vaultWith(session: string): Promise<string> {
  const dir = vault();
  await startSession(dir, session);
  return dir;
}

function file(dir: string, from: string, to: string, extra: Partial<FileArgs> = {}, ops?: FileOps) {
  return fileCommand({ vault: dir, from, to, json: false, env: {}, now: () => NOW, ...extra }, ops);
}

async function turnEnd(dir: string, session: string): Promise<HookDecision> {
  const result = await hook("turn-end", JSON.stringify({ agent: "claude-code", session }), {
    vault: dir,
    now: () => NOW,
  });
  expect(result.code).toBe(0);
  return JSON.parse(result.out) as HookDecision;
}

const read = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
const status = (dir: string) => git(dir, "status", "--porcelain=v1", "-uall").trim();
const headFiles = (dir: string) => git(dir, "show", "--no-renames", "--name-status", "--format=", "HEAD").trim();

describe("arguments and paths", () => {
  test("parses its arguments", () => {
    expect(parseFileArgs(["sources/_drop/a.pdf", "sources/home/a.pdf", "--json", "--session", "s1"], "/v")).toEqual({
      vault: "/v",
      from: "sources/_drop/a.pdf",
      to: "sources/home/a.pdf",
      json: true,
      session: "s1",
    });
    expect(parseFileArgs(["a", "b", "--vault", "x"], "/v")).toMatchObject({ vault: "/v/x" });
    expect(parseFileArgs(["a"], "/v")).toHaveProperty("error");
    expect(parseFileArgs(["a", "b", "c"], "/v")).toHaveProperty("error");
    expect(parseFileArgs(["a", "b", "--force"], "/v")).toEqual({ error: "Unknown option: --force" });
    expect(parseFileArgs(["a", "b", "--session"], "/v")).toEqual({ error: "--session needs an id" });
  });

  test("refuses traversal, hidden names, aliases of the drop folder and odd forms before touching anything", () => {
    const refused = [
      ["sources/_drop/../home/bills/2026-11-water.pdf", "sources/home/x.pdf"],
      ["sources/_drop/.gitkeep", "sources/home/keep"],
      ["sources/_DROP/a.pdf", "sources/home/a.pdf"],
      ["Sources/_drop/a.pdf", "sources/home/a.pdf"],
      ["/abs/sources/_drop/a.pdf", "sources/home/a.pdf"],
      ["sources\\_drop\\a.pdf", "sources/home/a.pdf"],
      ["sources/_drop/a.pdf", "sources/_Drop/a.pdf"],
      ["sources/_drop/a.pdf", "sources/_drop./a.pdf"],
      ["sources/_drop/a.pdf", "Sources/home/a.pdf"],
      ["sources/_drop/a.pdf", "sources/a.pdf"],
      ["sources/_drop/a.pdf", "notes/a.pdf"],
      ["sources/_drop/a.pdf", "sources/home/.git/a.pdf"],
      ["sources/_drop/a.pdf", "sources/home/a.pdf."],
      ["sources/_drop/a.pdf", "sources/home//a.pdf"],
      ["sources/_drop/a.pdf", "sources/home/Cafe\u0301.pdf"],
      ["sources/_drop/a\u0007.pdf", "sources/home/a.pdf"],
    ];
    for (const [from, to] of refused)
      expect(() => checkPaths(from as string, to as string), `${from} → ${to}`).toThrow();
    expect(checkPaths("sources/_drop/in/a.pdf", "sources/home/bills/Café.pdf").to).toHaveLength(4);
  });

  test("main wires the command and its help", async () => {
    expect(await run(["file", "--help"])).toMatchObject({ code: 0 });
    expect((await run(["file", "--help"])).out).toContain("lares file <sources/_drop/");
    expect((await run(["file", "only-one"])).code).toBe(2);
  });
});

describe("manual mode (no agent session)", () => {
  test("moves the document, keeps its bytes, records nothing and commits nothing", async () => {
    const dir = vault();
    write(dir, "sources/_drop/receipt.pdf", RECEIPT);
    const before = git(dir, "rev-parse", "HEAD");
    const result = await file(dir, "sources/_drop/receipt.pdf", "sources/home/receipts/2026-12-hardware.pdf");
    expect(result.code).toBe(0);
    expect(result.out).toContain("To commit it yourself, check Git's status, stage only sources/home/receipts/");
    expect(read(dir, "sources/home/receipts/2026-12-hardware.pdf")).toBe(RECEIPT);
    expect(existsSync(join(dir, "sources/_drop/receipt.pdf"))).toBe(false);
    expect(readdirSync(join(dir, "sources/_drop"))).toEqual([".gitkeep"]);
    expect(readdirSync(join(dir, "sources/home/receipts"))).toEqual(["2026-12-hardware.pdf"]);
    expect(git(dir, "rev-parse", "HEAD")).toBe(before);
    expect(status(dir)).toBe("?? sources/home/receipts/2026-12-hardware.pdf");
    expect(readTurnState(dir).paths).toEqual([]);
  });

  test("--json describes the move and the refusals", async () => {
    const dir = vault();
    write(dir, "sources/_drop/receipt.pdf", RECEIPT);
    const result = await file(dir, "sources/_drop/receipt.pdf", "sources/home/r.pdf", { json: true });
    expect(JSON.parse(result.out)).toMatchObject({
      state: "filed",
      from: "sources/_drop/receipt.pdf",
      to: "sources/home/r.pdf",
      bytes: RECEIPT.length,
      session: null,
      recorded: false,
      dropTracked: false,
      leftovers: [],
    });
    const refused = await file(dir, "sources/_drop/missing.pdf", "sources/home/m.pdf", { json: true });
    expect(refused.code).toBe(1);
    expect(JSON.parse(refused.out)).toMatchObject({ state: "not-filed" });
  });

  test("the filed document is a new file, never a link to the original", async () => {
    const dir = vault();
    write(dir, "sources/_drop/a.pdf", RECEIPT);
    linkSync(join(dir, "sources/_drop/a.pdf"), join(dir, "notes/a-copy.pdf"));
    const original = lstatSync(join(dir, "notes/a-copy.pdf")).ino;
    expect((await file(dir, "sources/_drop/a.pdf", "sources/home/a.pdf")).code).toBe(0);
    const filed = lstatSync(join(dir, "sources/home/a.pdf"));
    expect(filed.ino).not.toBe(original);
    expect(filed.nlink).toBe(1);
    writeFileSync(join(dir, "notes/a-copy.pdf"), "changed through the other link");
    expect(read(dir, "sources/home/a.pdf")).toBe(RECEIPT);
  });
});

describe("agent sessions", () => {
  test("the turn-end commits exactly the new file; the owner's staged work stays staged", async () => {
    const dir = vault();
    await startSession(dir, "sess-1");
    write(dir, "notes/home.md", "# Home\n\nOwner draft\n");
    git(dir, "add", "notes/home.md");
    write(dir, "sources/_drop/receipt.pdf", RECEIPT);
    const result = await file(dir, "sources/_drop/receipt.pdf", "sources/home/receipts/r.pdf", { session: "sess-1" });
    expect(result.code).toBe(0);
    expect(result.out).toContain("turn-end commit of session sess-1");
    expect(readTurnState(dir, "sess-1").paths).toEqual(["sources/_drop/receipt.pdf", "sources/home/receipts/r.pdf"]);

    const decision = await turnEnd(dir, "sess-1");
    expect(decision).toEqual({ decision: "done", context: expect.stringContaining("Committed") });
    expect(headFiles(dir)).toBe("A\tsources/home/receipts/r.pdf");
    expect(git(dir, "diff", "--cached", "--name-only").trim()).toBe("notes/home.md");
    expect(git(dir, "ls-files", "sources/_drop").trim()).toBe("sources/_drop/.gitkeep");
  });

  test("a drop file the agent wrote this turn: one clean commit of the new file, with no note about the drop path", async () => {
    const dir = vault();
    await startSession(dir, "sess-3");
    const from = "sources/_drop/scan.txt";
    const pre = await hook(
      "pre-write",
      JSON.stringify({ session: "sess-3", writes: [{ path: from, content: "Scan\n" }] }),
      {
        vault: dir,
        now: () => NOW,
      },
    );
    expect(JSON.parse(pre.out)).toEqual({ decision: "allow" });
    write(dir, from, "Scan\n");
    await hook("post-write", JSON.stringify({ session: "sess-3", paths: [from] }), { vault: dir, now: () => NOW });
    expect((await file(dir, from, "sources/home/scans/scan.txt", { session: "sess-3" })).code).toBe(0);
    const decision = await turnEnd(dir, "sess-3");
    expect(decision).toEqual({ decision: "done", context: expect.stringContaining("Committed") });
    expect(headFiles(dir)).toBe("A\tsources/home/scans/scan.txt");
    expect(status(dir)).toBe("");
    expect(readTurnState(dir, "sess-3").paths).toEqual([]);
  });

  test("a drop file Git tracked: the commit adds the new file and removes the drop copy, nothing else", async () => {
    const dir = vault();
    await startSession(dir, "sess-2");
    write(dir, "sources/_drop/statement.pdf", RECEIPT);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "drop");
    const result = await file(dir, "sources/_drop/statement.pdf", "sources/home/bank/2026-12.pdf", {
      env: { LARES_SESSION: "sess-2" },
    });
    expect(result.code).toBe(0);
    expect(result.out).toContain("removes sources/_drop/statement.pdf from Git");
    await turnEnd(dir, "sess-2");
    expect(headFiles(dir).split("\n").sort()).toEqual([
      "A\tsources/home/bank/2026-12.pdf",
      "D\tsources/_drop/statement.pdf",
    ]);
    expect(status(dir)).toBe("");
    // The Git floor's immutable-sources check sees an addition and a drop-folder deletion: nothing to refuse.
    const history = git(dir, "log", "--no-renames", "--name-status", "--format=", "-z", "HEAD", "--", "sources");
    expect(changedSources(history)).toEqual([]);
  });

  test("the only active session is used; several active sessions need --session", async () => {
    const dir = vault();
    await startSession(dir, "sess-a");
    write(dir, "sources/_drop/a.pdf", RECEIPT);
    expect((await file(dir, "sources/_drop/a.pdf", "sources/home/a.pdf")).code).toBe(0);
    expect(readTurnState(dir, "sess-a").paths).toEqual(["sources/_drop/a.pdf", "sources/home/a.pdf"]);

    await startSession(dir, "sess-b");
    write(dir, "sources/_drop/b.pdf", RECEIPT);
    const ambiguous = await file(dir, "sources/_drop/b.pdf", "sources/home/b.pdf");
    expect(ambiguous.code).toBe(2);
    expect(ambiguous.out).toContain("--session");
    expect(existsSync(join(dir, "sources/_drop/b.pdf"))).toBe(true);
  });

  test("a mistyped, unknown or idle session id is refused before anything is written", async () => {
    const dir = vault();
    await startSession(dir, "sess-1");
    await updateTurnState(
      dir,
      "sess-old",
      (s) => s,
      () => NOW - 2 * DAY,
    );
    write(dir, "sources/_drop/a.pdf", RECEIPT);
    const sessions = () => readdirSync(join(dir, ".lares/state/sessions")).sort();
    const known = sessions();
    for (const extra of [{ session: "sess-l" }, { env: { LARES_SESSION: "sess-l" } }, { session: "sess-old" }]) {
      const result = await file(dir, "sources/_drop/a.pdf", "sources/home/a.pdf", extra);
      expect(result.code, JSON.stringify(extra)).toBe(2);
      expect(result.out).toContain("No active agent session");
      expect(readdirSync(join(dir, "sources/home"))).toEqual(["bills"]);
      expect(read(dir, "sources/_drop/a.pdf")).toBe(RECEIPT);
      expect(sessions()).toEqual(known);
    }
    expect(readTurnState(dir, "sess-1").paths).toEqual([]);
    expect((await file(dir, "sources/_drop/a.pdf", "sources/home/a.pdf", { session: "sess-1" })).code).toBe(0);
  });

  test("a path another active session has pending is refused", async () => {
    const dir = vault();
    await startSession(dir, "mine");
    await updateTurnState(
      dir,
      "other",
      (s) => ({ ...s, paths: ["sources/home/c.pdf"] }),
      () => NOW,
    );
    write(dir, "sources/_drop/c.pdf", RECEIPT);
    const result = await file(dir, "sources/_drop/c.pdf", "sources/home/c.pdf", { session: "mine" });
    expect(result.code).toBe(1);
    expect(result.out).toContain("other");
    expect(existsSync(join(dir, "sources/_drop/c.pdf"))).toBe(true);
  });
});

describe("never replaces anything", () => {
  const refuses = async (dir: string, to: string, pattern: RegExp) => {
    write(dir, "sources/_drop/new.pdf", RECEIPT);
    const result = await file(dir, "sources/_drop/new.pdf", to, { session: "s" });
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(pattern);
    expect(result.out).toContain("Nothing was moved");
    expect(read(dir, "sources/_drop/new.pdf")).toBe(RECEIPT);
    expect(readTurnState(dir, "s").paths).toEqual([]);
  };

  test("a committed original, on disk or deleted, under any case or Unicode form", async () => {
    const dir = await vaultWith("s");
    await refuses(dir, "sources/home/bills/2026-11-water.pdf", /already exists|Git already knows/);
    await refuses(dir, "sources/home/Bills/2026-11-WATER.pdf", /may treat as the same name|Git already knows/);
    git(dir, "rm", "-q", "sources/home/bills/2026-11-water.pdf");
    git(dir, "commit", "-q", "-m", "an original deleted against the rules");
    await refuses(dir, "sources/home/bills/2026-11-water.pdf", /Git already knows/);
    await refuses(dir, "sources/HOME/bills/2026-11-water.pdf", /Git already knows/);
    write(dir, "sources/home/Cafe\u0301.pdf", "x");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "decomposed name");
    await refuses(dir, "sources/home/Café.pdf", /Git already knows|may treat as the same name/);
  });

  test("an untracked file, a staged file, a file under the path, or a path under a file", async () => {
    const dir = await vaultWith("s");
    write(dir, "sources/home/untracked.pdf", "owner's");
    await refuses(dir, "sources/home/untracked.pdf", /already exists/);
    expect(read(dir, "sources/home/untracked.pdf")).toBe("owner's");
    write(dir, "sources/home/staged.pdf", "staged");
    git(dir, "add", "sources/home/staged.pdf");
    await refuses(dir, "sources/home/staged.pdf", /already exists|Git already knows/);
    git(dir, "rm", "-q", "--cached", "sources/home/staged.pdf");
    write(dir, "sources/home/other.pdf", "x");
    git(dir, "add", "sources/home/other.pdf");
    await refuses(dir, "sources/home/bills", /already exists|Git already knows/);
    await refuses(dir, "sources/home/bills/2026-11-water.pdf/inside.pdf", /not a folder|Git knows/);
  });

  test("a document appearing at the destination during the move is never replaced", async () => {
    const dir = await vaultWith("s");
    write(dir, "sources/_drop/race.pdf", RECEIPT);
    const racing: FileOps = {
      ...NODE_FILE_OPS,
      link: (from, to) => {
        writeFileSync(to, "someone else's");
        NODE_FILE_OPS.link(from, to);
      },
    };
    const result = await file(dir, "sources/_drop/race.pdf", "sources/home/new/race.pdf", { session: "s" }, racing);
    expect(result.code).toBe(1);
    expect(result.out).toContain("appeared");
    expect(readdirSync(join(dir, "sources/home/new"))).toEqual(["race.pdf"]);
    expect(read(dir, "sources/home/new/race.pdf")).toBe("someone else's");
    expect(read(dir, "sources/_drop/race.pdf")).toBe(RECEIPT);
    expect(readTurnState(dir, "s").paths).toEqual([]);
  });

  test("a copy-only file system races the same way", async () => {
    const dir = vault();
    write(dir, "sources/_drop/race.pdf", RECEIPT);
    const dst = join(dir, "sources/home/race.pdf");
    const ops: FileOps = {
      ...NODE_FILE_OPS,
      link: () => {
        throw Object.assign(new Error("no links"), { code: "EPERM" });
      },
      createExclusive: (path, bytes, mode) => {
        if (path === dst) writeFileSync(path, "someone else's");
        return NODE_FILE_OPS.createExclusive(path, bytes, mode);
      },
    };
    const result = await file(dir, "sources/_drop/race.pdf", "sources/home/race.pdf", {}, ops);
    expect(result.code).toBe(1);
    expect(result.out).toContain("appeared");
    expect(readdirSync(join(dir, "sources/home")).sort()).toEqual(["bills", "race.pdf"]);
    expect(read(dir, "sources/home/race.pdf")).toBe("someone else's");
    expect(read(dir, "sources/_drop/race.pdf")).toBe(RECEIPT);
  });
});

describe("a drop path swapped or changed during the command", () => {
  const outsideFile = () => {
    const outside = tempVault({ git: false });
    cleanups.push(outside.cleanup);
    write(outside.dir, "outside.pdf", "outside the vault\n");
    return join(outside.dir, "outside.pdf");
  };
  /** Replaces the drop path with another regular file, or with a symlink to `target`. */
  const swap = (path: string, target?: string) => {
    const next = `${path}.next`;
    if (target === undefined) writeFileSync(next, "a different document\n");
    else symlinkSync(target, next);
    renameSync(next, path);
  };

  for (const kind of ["a regular file", "a symlink to a file outside the vault"]) {
    test(`replaced by ${kind} after it was checked: nothing is filed, the replacement is untouched`, async () => {
      const dir = await vaultWith("s");
      const target = kind.startsWith("a symlink") ? outsideFile() : undefined;
      write(dir, "sources/_drop/doc.pdf", RECEIPT);
      // Creating the destination folder is the last step before the move.
      const ops: FileOps = {
        ...NODE_FILE_OPS,
        mkdir: (path) => {
          swap(join(dir, "sources/_drop/doc.pdf"), target);
          NODE_FILE_OPS.mkdir(path);
        },
      };
      const result = await file(dir, "sources/_drop/doc.pdf", "sources/home/new/doc.pdf", { session: "s" }, ops);
      expect(result.code).toBe(1);
      expect(result.out).toContain("no longer the file that was checked");
      expect(result.out).not.toContain("git add");
      expect(existsSync(join(dir, "sources/home/new"))).toBe(false);
      const drop = join(dir, "sources/_drop/doc.pdf");
      if (target === undefined) expect(readFileSync(drop, "utf8")).toBe("a different document\n");
      else {
        expect(lstatSync(drop).isSymbolicLink()).toBe(true);
        expect(readFileSync(target, "utf8")).toBe("outside the vault\n");
      }
      expect(readTurnState(dir, "s").paths).toEqual([]);
    });

    const outcome = kind.startsWith("a symlink") ? "kept aside, never followed" : "put back";
    test(`replaced by ${kind} while it was filed: only the checked bytes are filed, the replacement is ${outcome}`, async () => {
      const dir = await vaultWith("s");
      const target = kind.startsWith("a symlink") ? outsideFile() : undefined;
      write(dir, "sources/_drop/doc.pdf", RECEIPT);
      const ops: FileOps = {
        ...NODE_FILE_OPS,
        link: (from, to) => {
          NODE_FILE_OPS.link(from, to);
          // Once, as the new file is published (not again when the replacement goes back).
          if (!to.includes("/sources/_drop/")) swap(join(dir, "sources/_drop/doc.pdf"), target);
        },
      };
      const result = await file(
        dir,
        "sources/_drop/doc.pdf",
        "sources/home/doc.pdf",
        { session: "s", json: true },
        ops,
      );
      expect(result.code).toBe(1);
      const out = JSON.parse(result.out) as { state: string; message: string; held?: string };
      expect(out.state).toBe("partial");
      expect(out.message).not.toContain("git add");
      expect(read(dir, "sources/home/doc.pdf")).toBe(RECEIPT);
      expect(lstatSync(join(dir, "sources/home/doc.pdf")).nlink).toBe(1);
      const drop = join(dir, "sources/_drop/doc.pdf");
      if (target === undefined) {
        expect(out.message).toContain("put back where it was");
        expect(out.held).toBeUndefined();
        expect(readFileSync(drop, "utf8")).toBe("a different document\n");
        expect(lstatSync(drop).nlink).toBe(1);
        expect(readdirSync(join(dir, "sources/_drop")).sort()).toEqual([".gitkeep", "doc.pdf"]);
      } else {
        // Linking a symlink back follows it on macOS: it stays under its private name, untouched, and the message
        // says how to move it back.
        const held = out.held as string;
        expect(held).toMatch(/sources\/_drop\/\.lares-file-.*\.hold$/);
        expect(lstatSync(held).isSymbolicLink()).toBe(true);
        expect(out.message).toContain(`moved aside to ${held} and kept there untouched`);
        expect(out.message).toContain(`move it back to ${drop} only while nothing is there`);
        expect(existsSync(drop)).toBe(false);
        expect(lstatSync(target).nlink).toBe(1);
        expect(readFileSync(target, "utf8")).toBe("outside the vault\n");
        expect(readdirSync(join(dir, "sources/_drop")).sort()).toEqual([".gitkeep", basename(held)]);
      }
      expect(readdirSync(join(dir, "sources/home")).sort()).toEqual(["bills", "doc.pdf"]);
      expect(readTurnState(dir, "s").paths).toEqual([]);
    });
  }

  test("edited in place while it was filed: the checked bytes are filed, the edited drop file is put back", async () => {
    const dir = await vaultWith("s");
    write(dir, "sources/_drop/edit.pdf", RECEIPT);
    const ops: FileOps = {
      ...NODE_FILE_OPS,
      link: (from, to) => {
        NODE_FILE_OPS.link(from, to);
        writeFileSync(join(dir, "sources/_drop/edit.pdf"), `${RECEIPT}appended\n`);
      },
    };
    const result = await file(dir, "sources/_drop/edit.pdf", "sources/home/edit.pdf", { session: "s" }, ops);
    expect(result.code).toBe(1);
    expect(read(dir, "sources/home/edit.pdf")).toBe(RECEIPT);
    expect(read(dir, "sources/_drop/edit.pdf")).toBe(`${RECEIPT}appended\n`);
    expect(readTurnState(dir, "s").paths).toEqual([]);
  });
});

describe("putting an entry back at the drop path never replaces anything", () => {
  const DROP = "sources/_drop/doc.pdf";
  const COMPETING = "a newer document a sync client wrote\n";
  /**
   * The ops of a move where the drop path is swapped for another file right after the new file is published, so the
   * entry moved aside has to go back; `during` runs as it goes back (by whichever call puts it there).
   */
  const racing = (dir: string, during: (drop: string, hold: string) => void, extra: Partial<FileOps> = {}) => {
    const drop = join(dir, DROP);
    let swapped = false;
    return {
      ...NODE_FILE_OPS,
      ...extra,
      link: (from: string, to: string) => {
        if (to === drop) during(drop, from);
        (extra.link ?? NODE_FILE_OPS.link)(from, to);
        if (!swapped && to !== drop) {
          swapped = true;
          writeFileSync(`${drop}.next`, "a different document\n");
          renameSync(`${drop}.next`, drop);
        }
      },
      // The rename the put-back used before: anything racing it would have been replaced.
      rename: (from: string, to: string) => {
        if (to === drop) during(drop, from);
        NODE_FILE_OPS.rename(from, to);
      },
    } satisfies FileOps;
  };
  const heldOf = (out: { held?: string }) => {
    expect(out.held).toMatch(/sources\/_drop\/\.lares-file-.*\.hold$/);
    return out.held as string;
  };

  test("a file appearing at the drop path as the entry goes back is kept; the entry stays aside", async () => {
    const dir = await vaultWith("s");
    write(dir, DROP, RECEIPT);
    const ops = racing(dir, (drop) => writeFileSync(drop, COMPETING));
    const result = await file(dir, DROP, "sources/home/doc.pdf", { session: "s", json: true }, ops);
    expect(result.code).toBe(1);
    const out = JSON.parse(result.out) as { state: string; message: string; held?: string };
    expect(out.state).toBe("partial");
    expect(read(dir, DROP)).toBe(COMPETING);
    const held = heldOf(out);
    expect(readFileSync(held, "utf8")).toBe("a different document\n");
    expect(out.message).toContain("something else is at the drop path now");
    expect(out.message).toContain(`move it back to ${join(dir, DROP)} only while nothing is there`);
    expect(out.message).toContain("keep both and compare them first. Never replace either one");
    expect(read(dir, "sources/home/doc.pdf")).toBe(RECEIPT);
    expect(readTurnState(dir, "s").paths).toEqual([]);
  });

  test("the drop file can't be removed and a file appears as it goes back: both kept, the new file too", async () => {
    const dir = await vaultWith("s");
    write(dir, DROP, RECEIPT);
    const drop = join(dir, DROP);
    const ops: FileOps = {
      ...NODE_FILE_OPS,
      unlink: (path) => {
        if (path.endsWith(".hold")) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        NODE_FILE_OPS.unlink(path);
      },
      link: (from, to) => {
        if (to === drop) writeFileSync(drop, COMPETING);
        NODE_FILE_OPS.link(from, to);
      },
      rename: (from, to) => {
        if (to === drop) writeFileSync(drop, COMPETING);
        NODE_FILE_OPS.rename(from, to);
      },
    };
    const result = await file(dir, DROP, "sources/home/doc.pdf", { session: "s", json: true }, ops);
    expect(result.code).toBe(1);
    const out = JSON.parse(result.out) as { state: string; message: string; held?: string };
    expect(out.state).toBe("partial");
    expect(out.message).toContain("EBUSY");
    expect(read(dir, DROP)).toBe(COMPETING);
    // The checked drop file is under its private name, and its bytes are also filed: nothing of it is lost.
    expect(readFileSync(heldOf(out), "utf8")).toBe(RECEIPT);
    expect(read(dir, "sources/home/doc.pdf")).toBe(RECEIPT);
    expect(readTurnState(dir, "s").paths).toEqual([]);
  });

  test("without hard links the entry is kept aside rather than renamed back", async () => {
    const dir = await vaultWith("s");
    write(dir, DROP, RECEIPT);
    const drop = join(dir, DROP);
    const ops = racing(dir, () => {}, {
      link: (from, to) => {
        if (to === drop) throw Object.assign(new Error("no links"), { code: "ENOTSUP" });
        NODE_FILE_OPS.link(from, to);
      },
    });
    const result = await file(dir, DROP, "sources/home/doc.pdf", { json: true }, ops);
    expect(result.code).toBe(1);
    const out = JSON.parse(result.out) as { state: string; message: string; held?: string };
    expect(out.state).toBe("partial");
    expect(out.message).toContain("ENOTSUP");
    expect(existsSync(drop)).toBe(false);
    expect(readFileSync(heldOf(out), "utf8")).toBe("a different document\n");
    expect(read(dir, "sources/home/doc.pdf")).toBe(RECEIPT);
  });

  test("a folder found at the drop path is kept aside, untouched", async () => {
    const dir = await vaultWith("s");
    write(dir, DROP, RECEIPT);
    const drop = join(dir, DROP);
    const ops: FileOps = {
      ...NODE_FILE_OPS,
      link: (from, to) => {
        NODE_FILE_OPS.link(from, to);
        if (existsSync(drop) && lstatSync(drop).isFile()) {
          renameSync(drop, `${drop}.old`);
          mkdirSync(drop);
          writeFileSync(join(drop, "inside.txt"), "kept\n");
        }
      },
    };
    const result = await file(dir, DROP, "sources/home/doc.pdf", { json: true }, ops);
    const out = JSON.parse(result.out) as { state: string; message: string; held?: string };
    expect(out.state).toBe("partial");
    expect(out.message).toContain("not a regular file");
    expect(readFileSync(join(heldOf(out), "inside.txt"), "utf8")).toBe("kept\n");
    expect(existsSync(drop)).toBe(false);
  });

  test("a symlink swapped in under the private name as it goes back: nothing is removed, the message says so", async () => {
    const dir = await vaultWith("s");
    const outside = tempVault({ git: false });
    cleanups.push(outside.cleanup);
    write(outside.dir, "outside.pdf", "outside the vault\n");
    const target = join(outside.dir, "outside.pdf");
    write(dir, DROP, RECEIPT);
    const ops = racing(dir, (_drop, hold) => {
      renameSync(hold, `${hold}.was`);
      symlinkSync(target, hold);
    });
    const result = await file(dir, DROP, "sources/home/doc.pdf", { json: true }, ops);
    expect(result.code).toBe(1);
    const out = JSON.parse(result.out) as { state: string; message: string; held?: string };
    expect(out.state).toBe("partial");
    expect(out.message).toContain("is not that file");
    const held = heldOf(out);
    // Whatever the platform's link did with the symlink, nothing was removed and the outside file is unchanged.
    expect(lstatSync(held).isSymbolicLink()).toBe(true);
    expect(readFileSync(`${held}.was`, "utf8")).toBe("a different document\n");
    expect(readFileSync(target, "utf8")).toBe("outside the vault\n");
    expect(read(dir, "sources/home/doc.pdf")).toBe(RECEIPT);
  });
});

// Quotes, `$`, backticks and `;` are valid file names here (Windows refuses `"`, and has no read-only folders): messages
// describe the steps and never build a command.
describe.skipIf(process.platform === "win32")("names that would mean something to a shell", () => {
  const NAME = `it's "a" $(touch pwned) \`x\`; $HOME.pdf`;
  const noCommand = (text: string) => {
    expect(text).not.toContain("git add");
    expect(text).not.toContain("git commit");
    expect(text).not.toContain("mv ");
  };

  test("filing without a session: the commit is described in steps naming the exact paths", async () => {
    const dir = vault();
    write(dir, `sources/_drop/${NAME}`, RECEIPT);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "drop");
    const result = await file(dir, `sources/_drop/${NAME}`, `sources/home/${NAME}`);
    expect(result.code).toBe(0);
    noCommand(result.out);
    expect(result.out).toContain(
      `stage only sources/home/${NAME} and the removal of sources/_drop/${NAME}, and commit only that, leaving anything else you have staged out of the commit.`,
    );
    expect(read(dir, `sources/home/${NAME}`)).toBe(RECEIPT);
    expect(existsSync(join(dir, "pwned"))).toBe(false);
  });

  test("filed but not recorded: the same steps, no command", async () => {
    const dir = await vaultWith("s");
    write(dir, `sources/_drop/${NAME}`, RECEIPT);
    // The session's turn state can't be written once the move ran: its folder becomes read-only right then.
    const sessions = join(dir, ".lares/state/sessions");
    const ops: FileOps = {
      ...NODE_FILE_OPS,
      unlink: (path) => {
        NODE_FILE_OPS.unlink(path);
        if (path.endsWith(".hold")) chmodSync(sessions, 0o500);
      },
    };
    let result: Awaited<ReturnType<typeof file>>;
    try {
      result = await file(dir, `sources/_drop/${NAME}`, `sources/home/${NAME}`, { session: "s" }, ops);
    } finally {
      chmodSync(sessions, 0o700);
    }
    expect(result.code).toBe(1);
    expect(result.out).toContain("could not be recorded");
    noCommand(result.out);
    expect(result.out).toContain(
      `To commit it yourself, check Git's status, stage only sources/home/${NAME}, and commit only that`,
    );
    expect(read(dir, `sources/home/${NAME}`)).toBe(RECEIPT);
  });

  test("an entry kept aside: plain steps to restore it, never a command", async () => {
    const dir = await vaultWith("s");
    const drop = join(dir, `sources/_drop/${NAME}`);
    write(dir, `sources/_drop/${NAME}`, RECEIPT);
    let swapped = false;
    const ops: FileOps = {
      ...NODE_FILE_OPS,
      link: (from, to) => {
        if (to === drop) writeFileSync(drop, "a newer document\n");
        NODE_FILE_OPS.link(from, to);
        if (!swapped && to !== drop) {
          swapped = true;
          writeFileSync(`${drop}.next`, "a different document\n");
          renameSync(`${drop}.next`, drop);
        }
      },
    };
    const result = await file(dir, `sources/_drop/${NAME}`, `sources/home/${NAME}`, { json: true }, ops);
    const out = JSON.parse(result.out) as { state: string; message: string; held?: string };
    expect(out.state).toBe("partial");
    noCommand(out.message);
    expect(out.message).toContain(`move it back to ${drop} only while nothing is there`);
    expect(readFileSync(out.held as string, "utf8")).toBe("a different document\n");
    expect(readFileSync(drop, "utf8")).toBe("a newer document\n");
    expect(read(dir, `sources/home/${NAME}`)).toBe(RECEIPT);
  });
});

describe("interruptions keep the drop file", () => {
  const failing = (match: (path: string) => boolean, op: "unlink" | "rename" | "createExclusive", code: string) => {
    const fail = () => {
      throw Object.assign(new Error(code), { code });
    };
    return {
      ...NODE_FILE_OPS,
      [op]: (...args: [string, never, never]) =>
        match(args[0]) ? fail() : (NODE_FILE_OPS[op] as (...a: unknown[]) => unknown)(...args),
    } as FileOps;
  };
  const expectUntouched = (dir: string, name: string) => {
    expect(read(dir, `sources/_drop/${name}`)).toBe(RECEIPT);
    expect(readdirSync(join(dir, "sources/_drop")).sort()).toEqual([".gitkeep", name]);
    expect(existsSync(join(dir, "sources/home/deep"))).toBe(false);
    expect(readTurnState(dir, "s").paths).toEqual([]);
  };

  test("the new file can't be written", async () => {
    const dir = await vaultWith("s");
    write(dir, "sources/_drop/a.pdf", RECEIPT);
    const ops = failing(() => true, "createExclusive", "ENOSPC");
    const result = await file(dir, "sources/_drop/a.pdf", "sources/home/deep/a.pdf", { session: "s" }, ops);
    expect(result.code).toBe(1);
    expect(result.out).toContain("ENOSPC");
    expectUntouched(dir, "a.pdf");
  });

  test("the drop file can't be moved aside: the new file is removed again", async () => {
    const dir = await vaultWith("s");
    write(dir, "sources/_drop/a.pdf", RECEIPT);
    const ops = failing((p) => p.includes("_drop"), "rename", "EACCES");
    const result = await file(dir, "sources/_drop/a.pdf", "sources/home/deep/a.pdf", { session: "s" }, ops);
    expect(result.code).toBe(1);
    expect(result.out).toContain("EACCES");
    expect(result.out).toContain("is where it was");
    expectUntouched(dir, "a.pdf");
  });

  test("the drop file can't be removed: it is put back and the new file removed again", async () => {
    const dir = await vaultWith("s");
    write(dir, "sources/_drop/a.pdf", RECEIPT);
    const ino = lstatSync(join(dir, "sources/_drop/a.pdf")).ino;
    const ops = failing((p) => p.endsWith(".hold"), "unlink", "EBUSY");
    const result = await file(dir, "sources/_drop/a.pdf", "sources/home/deep/a.pdf", { session: "s", json: true }, ops);
    expect(result.code).toBe(1);
    const out = JSON.parse(result.out) as { state: string; message: string; leftovers: string[] };
    expect(out.state).toBe("not-filed");
    expect(out.message).toContain("EBUSY");
    expect(out.message).toContain("is where it was");
    // Put back with a link, so the private name that can't be removed is a second name of the same file.
    expect(lstatSync(join(dir, "sources/_drop/a.pdf")).ino).toBe(ino);
    expect(out.leftovers).toHaveLength(1);
    expect(lstatSync(out.leftovers[0] as string).ino).toBe(ino);
    expect(out.message).toContain(out.leftovers[0] as string);
    expect(read(dir, "sources/_drop/a.pdf")).toBe(RECEIPT);
    expect(existsSync(join(dir, "sources/home/deep"))).toBe(false);
    expect(readTurnState(dir, "s").paths).toEqual([]);
  });

  test("the temporary copy can't be removed: filed, and the leftover is named", async () => {
    const dir = await vaultWith("s");
    write(dir, "sources/_drop/a.pdf", RECEIPT);
    const ops = failing((p) => p.endsWith(".tmp"), "unlink", "EBUSY");
    const result = await file(dir, "sources/_drop/a.pdf", "sources/home/a.pdf", { session: "s", json: true }, ops);
    expect(result.code).toBe(0);
    const out = JSON.parse(result.out) as { leftovers: string[] };
    expect(out.leftovers).toHaveLength(1);
    expect(out.leftovers[0]).toMatch(/sources\/home\/\.lares-file-.*\.tmp$/);
    expect(read(dir, "sources/home/a.pdf")).toBe(RECEIPT);
    expect(readTurnState(dir, "s").paths).toEqual(["sources/_drop/a.pdf", "sources/home/a.pdf"]);
  });

  test("without hard links, an exclusive copy is checked before the drop entry goes", async () => {
    const dir = await vaultWith("s");
    write(dir, "sources/_drop/copy.pdf", RECEIPT);
    const linkless: FileOps = {
      ...NODE_FILE_OPS,
      link: () => {
        throw Object.assign(new Error("no links"), { code: "ENOTSUP" });
      },
    };
    const result = await file(dir, "sources/_drop/copy.pdf", "sources/home/copy.pdf", { session: "s" }, linkless);
    expect(result.code).toBe(0);
    expect(read(dir, "sources/home/copy.pdf")).toBe(RECEIPT);
    expect(readdirSync(join(dir, "sources/home")).sort()).toEqual(["bills", "copy.pdf"]);
    expect(existsSync(join(dir, "sources/_drop/copy.pdf"))).toBe(false);
  });

  test("a lock left behind by a stopped command stops it before anything moves", async () => {
    const dir = vault();
    write(dir, "sources/_drop/a.pdf", RECEIPT);
    mkdirSync(join(dir, ".lares/state"), { recursive: true });
    writeFileSync(join(dir, ".lares/state/file.lock"), `999999999\n${hostname()}\n2026-12-01T00:00:00Z\n`);
    const result = await file(dir, "sources/_drop/a.pdf", "sources/home/a.pdf");
    expect(result.code).toBe(1);
    expect(result.out).toContain("Nothing was moved");
    expect(existsSync(join(dir, "sources/_drop/a.pdf"))).toBe(true);
  });
});

describe("history that Git can't fully show is never trusted", () => {
  /** Everything a refusal must leave as it was: the drop folder, the destination's folders and Git's status. */
  const snapshot = (dir: string) => ({
    sources: readdirSync(join(dir, "sources"), { recursive: true }).sort(),
    status: status(dir),
  });
  const refusesUntouched = async (dir: string, to: string, pattern: RegExp, code: number, extra = {}) => {
    write(dir, "sources/_drop/new.pdf", RECEIPT);
    const before = snapshot(dir);
    const result = await file(dir, "sources/_drop/new.pdf", to, extra);
    expect(result.code, result.out).toBe(code);
    expect(result.out).toMatch(pattern);
    expect(result.out).toContain("Nothing was moved");
    expect(read(dir, "sources/_drop/new.pdf")).toBe(RECEIPT);
    expect(snapshot(dir)).toEqual(before);
  };
  /** A commit that merges a side branch; `change` edits the merge result before it is committed. */
  const merge = (dir: string, branch: string, change: () => void) => {
    git(dir, "checkout", "-q", "-b", branch);
    write(dir, `notes/${branch}.md`, `# ${branch}\n`);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", `${branch} work`);
    git(dir, "checkout", "-q", "main");
    write(dir, `notes/${branch}-main.md`, "# main\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", `main work beside ${branch}`);
    git(dir, "merge", "-q", "--no-ff", "--no-commit", branch);
    change();
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", `merge ${branch}`);
  };
  /** The names Git reports for `path` in the history of HEAD without merge diffs (what a plain `git log` shows). */
  const plainHistory = (dir: string, path: string) =>
    git(dir, "log", "--full-history", "--format=", "--name-only", "--no-renames", "HEAD", "--", path).trim();
  const clone = (from: string, ...options: string[]) => {
    const parent = mkdtempSync(join(tmpdir(), "lares-clone-"));
    cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
    const dir = join(parent, "vault");
    git(parent, "clone", "-q", ...options, `file://${from}`, dir);
    return dir;
  };

  /** A vault whose history has a used and deleted name under sources/, with one later commit. */
  const withDeletedOriginal = () => {
    const dir = vault();
    write(dir, "sources/home/old/2026-10-gas.pdf", "%PDF-1.4\nFictional gas bill\n%%EOF\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "an original");
    git(dir, "rm", "-q", "sources/home/old/2026-10-gas.pdf");
    git(dir, "commit", "-q", "-m", "deleted against the rules");
    write(dir, "notes/home.md", "# Home\n\nLater\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "later");
    return dir;
  };

  test("a shallow clone is refused before anything is filed, with the way to fix it", async () => {
    const full = clone(withDeletedOriginal());
    expect(git(full, "rev-parse", "--is-shallow-repository").trim()).toBe("false");
    await refusesUntouched(full, "sources/home/old/2026-10-gas.pdf", /Git already knows/, 1);

    const shallow = clone(withDeletedOriginal(), "--depth", "1");
    expect(git(shallow, "rev-parse", "--is-shallow-repository").trim()).toBe("true");
    // The cut-off history no longer holds the deleted original: only the shallow refusal stands in the way.
    expect(git(shallow, "log", "--format=%H", "--", "sources/home/old").trim()).toBe("");
    for (const to of ["sources/home/old/2026-10-gas.pdf", "sources/home/brand-new/doc.pdf"]) {
      await refusesUntouched(shallow, to, /shallow Git clone[\s\S]*git fetch --unshallow/, 1);
      expect(existsSync(join(shallow, "sources/home/brand-new"))).toBe(false);
    }
    // --json says the same, as a refusal.
    const json = await file(shallow, "sources/_drop/new.pdf", "sources/home/x.pdf", { json: true });
    expect(json.code).toBe(1);
    expect(JSON.parse(json.out)).toMatchObject({ state: "not-filed" });
  });

  test("a shallow check that can't be read fails closed with a Git error, nothing moved", async () => {
    const unreadable: [string, Runner][] = [
      [
        "did not run",
        (cmd, options) => (cmd.includes("--is-shallow-repository") ? Promise.resolve(null) : runProcess(cmd, options)),
      ],
      [
        "failed (an old Git)",
        (cmd, options) =>
          cmd.includes("--is-shallow-repository")
            ? Promise.resolve({ code: 129, stdout: "--is-shallow-repository\n", stderr: "unknown option" })
            : runProcess(cmd, options),
      ],
      [
        "answered something else",
        (cmd, options) =>
          cmd.includes("--is-shallow-repository")
            ? Promise.resolve({ code: 0, stdout: "maybe\n", stderr: "" })
            : runProcess(cmd, options),
      ],
    ];
    for (const [what, runner] of unreadable) {
      const dir = vault();
      await refusesUntouched(dir, "sources/home/new/doc.pdf", /Git could not be read/, 2, { run: runner });
      expect(existsSync(join(dir, "sources/home/new")), what).toBe(false);
    }
  });

  test("a name added only by a merge commit is refused once its file is gone from disk and the index", async () => {
    const dir = vault();
    merge(dir, "side", () =>
      write(dir, "sources/home/merged/2026-12-tax.pdf", "%PDF-1.4\nFictional tax letter\n%%EOF\n"),
    );
    git(dir, "rm", "-q", "sources/home/merged/2026-12-tax.pdf");
    // A plain log shows nothing for it: only the merge diff does.
    expect(plainHistory(dir, "sources/home/merged")).toBe("");
    await refusesUntouched(dir, "sources/home/merged/2026-12-tax.pdf", /Git already knows/, 1);
    await refusesUntouched(dir, "sources/home/MERGED/2026-12-TAX.pdf", /Git already knows/, 1);
    expect(existsSync(join(dir, "sources/home/merged/2026-12-tax.pdf"))).toBe(false);
  });

  test("a name added and deleted only by merge commits is refused", async () => {
    const dir = vault();
    merge(dir, "first", () =>
      write(dir, "sources/home/merged/2026-12-tax.pdf", "%PDF-1.4\nFictional tax letter\n%%EOF\n"),
    );
    merge(dir, "second", () => git(dir, "rm", "-q", "sources/home/merged/2026-12-tax.pdf"));
    expect(existsSync(join(dir, "sources/home/merged/2026-12-tax.pdf"))).toBe(false);
    expect(git(dir, "ls-files", "sources/home/merged").trim()).toBe("");
    expect(plainHistory(dir, "sources/home/merged")).toBe("");
    await refusesUntouched(dir, "sources/home/merged/2026-12-tax.pdf", /Git already knows/, 1);
  });

  test("a name deleted only by a merge commit is refused", async () => {
    const dir = vault();
    merge(dir, "side", () => git(dir, "rm", "-q", "sources/home/bills/2026-11-water.pdf"));
    expect(existsSync(join(dir, "sources/home/bills/2026-11-water.pdf"))).toBe(false);
    await refusesUntouched(dir, "sources/home/bills/2026-11-water.pdf", /Git already knows/, 1);
  });

  test("a repository with no commit yet still files, and a merge in the history doesn't block a new name", async () => {
    const unborn = tempVault();
    cleanups.push(unborn.cleanup);
    write(unborn.dir, "sources/_drop/a.pdf", RECEIPT);
    expect((await file(unborn.dir, "sources/_drop/a.pdf", "sources/home/a.pdf")).code).toBe(0);
    expect(read(unborn.dir, "sources/home/a.pdf")).toBe(RECEIPT);

    const dir = vault();
    merge(dir, "side", () => {});
    write(dir, "sources/_drop/b.pdf", RECEIPT);
    expect((await file(dir, "sources/_drop/b.pdf", "sources/home/b.pdf")).code).toBe(0);
    expect(read(dir, "sources/home/b.pdf")).toBe(RECEIPT);
  });
});

describe("refusals", () => {
  const refused = async (dir: string, from: string, to: string, pattern: RegExp, code = 1) => {
    const result = await file(dir, from, to, code === 1 ? { session: "s" } : {});
    expect(result.code, result.out).toBe(code);
    expect(result.out).toMatch(pattern);
    if (code === 1) expect(readTurnState(dir, "s").paths).toEqual([]);
  };

  test("symlinks: as the drop file, as a folder on either path", async () => {
    const dir = await vaultWith("s");
    const outside = tempVault({ git: false });
    cleanups.push(outside.cleanup);
    write(outside.dir, "real.pdf", RECEIPT);
    symlinkSync(join(outside.dir, "real.pdf"), join(dir, "sources/_drop/link.pdf"));
    await refused(dir, "sources/_drop/link.pdf", "sources/home/link.pdf", /symlink|regular file/);
    symlinkSync(outside.dir, join(dir, "sources/_drop/sub"));
    await refused(dir, "sources/_drop/sub/real.pdf", "sources/home/real.pdf", /symlink|not a folder/);
    write(dir, "sources/_drop/ok.pdf", RECEIPT);
    symlinkSync(outside.dir, join(dir, "sources/elsewhere"));
    await refused(dir, "sources/_drop/ok.pdf", "sources/elsewhere/ok.pdf", /symlink|not a folder/);
    expect(existsSync(join(outside.dir, "ok.pdf"))).toBe(false);
    expect(read(dir, "sources/_drop/ok.pdf")).toBe(RECEIPT);
  });

  test("a credential in the document; the message never shows it", async () => {
    const dir = await vaultWith("s");
    const key = ["-----BEGIN OPENSSH", "PRIVATE KEY-----"].join(" ");
    write(dir, "sources/_drop/key.txt", `notes\n${key}\nb3BlbnNzaC1rZXktdjEAAAAA\n`);
    await refused(dir, "sources/_drop/key.txt", "sources/home/key.txt", /secret\.private-key/);
    const result = await file(dir, "sources/_drop/key.txt", "sources/home/key.txt");
    expect(result.out).not.toContain("b3BlbnNzaC1rZXktdjEAAAAA");
    expect(existsSync(join(dir, "sources/_drop/key.txt"))).toBe(true);
  });

  test("the owner's staged or unstaged changes to the drop file", async () => {
    const dir = await vaultWith("s");
    write(dir, "sources/_drop/staged.pdf", RECEIPT);
    git(dir, "add", "sources/_drop/staged.pdf");
    await refused(dir, "sources/_drop/staged.pdf", "sources/home/staged.pdf", /staged/);
    git(dir, "commit", "-q", "-m", "drop");
    write(dir, "sources/_drop/staged.pdf", `${RECEIPT}edit\n`);
    await refused(dir, "sources/_drop/staged.pdf", "sources/home/staged.pdf", /uncommitted changes/);
  });

  test("an ignored destination, a nested repository, a missing drop file, a case alias of the drop file", async () => {
    const dir = await vaultWith("s");
    write(dir, ".gitignore", "*.tmp\n");
    write(dir, "sources/_drop/a.tmp", RECEIPT);
    await refused(dir, "sources/_drop/a.tmp", "sources/home/a.tmp", /ignores/);
    write(dir, "sources/_drop/b.pdf", RECEIPT);
    mkdirSync(join(dir, "sources/nested/.git"), { recursive: true });
    await refused(dir, "sources/_drop/b.pdf", "sources/nested/b.pdf", /separate Git repository/);
    await refused(dir, "sources/_drop/none.pdf", "sources/home/none.pdf", /not found/);
    await refused(dir, "sources/_drop/B.pdf", "sources/home/b.pdf", /may treat as the same name/);
  });

  test("outside a Git repository, or outside a vault", async () => {
    const plain = tempVault({ git: false });
    cleanups.push(plain.cleanup);
    write(plain.dir, "sources/_drop/a.pdf", RECEIPT);
    await refused(plain.dir, "sources/_drop/a.pdf", "sources/home/a.pdf", /not a Git repository/, 2);
    expect(existsSync(join(plain.dir, "sources/_drop/a.pdf"))).toBe(true);
    expect((await file(join(plain.dir, "missing"), "sources/_drop/a.pdf", "sources/home/a.pdf")).code).toBe(2);
  });
});
