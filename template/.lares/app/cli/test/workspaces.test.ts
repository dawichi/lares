import { afterEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { agenda, buildSnapshot, isBackupExcluded, readVaultFiles } from "@lares/core";
import { BunVaultReader } from "../src/fs-reader.ts";
import { GitIndexReader } from "../src/git-index-reader.ts";
import { hook, writeProblems } from "../src/hook.ts";
import { runProcess } from "../src/process.ts";
import { readTurnState } from "../src/turn-state.ts";
import { workspaceCommand, workspaceProblems } from "../src/workspaces.ts";
import { fullVault, git, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
function vault(full = false) {
  const v = full ? fullVault() : tempVault();
  cleanups.push(v.cleanup);
  return v.dir;
}
async function shell(root: string, command: string, cwd = root) {
  const result = await hook("pre-bash", JSON.stringify({ command, cwd }), { vault: root });
  return JSON.parse(result.out).decision;
}
test("a workspace is neither content nor backup data, even before registration", async () => {
  const root = vault();
  write(root, "workspaces/source/note.md", "---\ntype: broken\n---\n");
  write(root, "mirrors/inventory.md", "Current copy");
  write(root, "notes/idea.md", "An idea");
  const files = await readVaultFiles(new BunVaultReader(root));
  expect([...files.keys()].map(String).filter((p) => !p.startsWith(".lares"))).toEqual(["notes/idea.md"]);
  expect(isBackupExcluded("workspaces/source/note.md")).toBe(true);
  expect(isBackupExcluded("mirrors/inventory.md")).toBe(false);
  expect(workspaceProblems(root).length).toBe(1);
  git(root, "add", "-f", "workspaces/source/note.md");
  await expect(new GitIndexReader(root, runProcess).listFiles()).rejects.toThrow("must never be tracked");
});
test("approved workspaces let a single session work across repos without granting vault operations", async () => {
  const root = vault();
  write(root, ".gitignore", "/workspaces/\n.lares/state/\n");
  const folder = "workspaces/demo";
  const repo = join(root, folder, "site");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q");
  const path = join(repo, "index.md");
  expect(writeProblems(root, [{ path }])).toHaveLength(1);
  expect(workspaceCommand(["add", folder], root).code).toBe(0);
  expect(workspaceProblems(root)).toEqual([]);
  expect(writeProblems(root, [{ path }])).toEqual([]);
  expect(writeProblems(root, [{ path: join(repo, ".git/config") }])).toHaveLength(1);
  expect(await shell(root, "git push", repo)).toBe("allow");
  expect(await shell(root, "git -C workspaces/demo/site push origin feature")).toBe("allow");
  expect(await shell(root, "git -C workspaces/demo/site remote add upstream example")).toBe("allow");
  for (const cmd of [
    "git push",
    "git -C workspaces/demo push",
    "git -C workspaces/demo/site push --no-verify",
    "git -C workspaces/demo/site --git-dir=.git push",
    "git -C workspaces/demo/site push && git push",
    "GIT_DIR=.git git -C workspaces/demo/site push",
  ])
    expect(await shell(root, cmd)).toBe("deny");
  await hook("post-write", JSON.stringify({ paths: [path] }), { vault: root });
  expect(readTurnState(root).paths).toEqual([]);
  expect(workspaceCommand(["remove", folder], root).code).toBe(0);
  expect(await shell(root, "git push", repo)).toBe("deny");
});
test("a refusal outside the vault says to ask the owner and how a folder is approved", () => {
  const root = vault();
  write(root, ".gitignore", "/workspaces/\n.lares/state/\n");
  for (const path of [join(root, "..", "elsewhere.md"), "workspaces/demo/a.md"]) {
    const [problem = ""] = writeProblems(root, [{ path }]);
    expect(problem).toStartWith(`${path}: `);
    expect(problem).toContain("Ask the owner first");
    expect(problem).toContain('lares workspace add "<folder>"');
    // The question comes before the command: an agent must not approve a folder on its own.
    expect(problem.indexOf("Ask the owner first")).toBeLessThan(problem.indexOf("lares workspace add"));
  }
});
test("a protected location stays refused in an approved folder, and approval is not offered", () => {
  const root = vault();
  write(root, ".gitignore", "/workspaces/\n.lares/state/\n");
  mkdirSync(join(root, "workspaces/demo"), { recursive: true });
  const paths = [".lares/a.md", ".git/config", ".ssh/config", ".GnuPG/a"].map((p) => `workspaces/demo/${p}`);
  const check = () => {
    for (const path of [...paths, join(root, "..", ".lares/a.md")]) {
      const [problem = ""] = writeProblems(root, [{ path }]);
      expect(problem).toStartWith(`${path}: `);
      expect(problem).toContain("even inside an approved folder");
      expect(problem).not.toContain("workspace add");
    }
  };
  check();
  expect(workspaceCommand(["add", "workspaces/demo"], root).code).toBe(0);
  expect(writeProblems(root, [{ path: "workspaces/demo/a.md" }])).toEqual([]);
  check();
});
test("external output grants refuse nested vaults, unapproved siblings and symlinks", async () => {
  const root = vault(),
    other = vault();
  const parent = join(root, "..", `output-${root.split(/[\\/]/).at(-1)}`);
  const dir = join(parent, "designs");
  mkdirSync(dir, { recursive: true });
  cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
  git(dir, "init", "-q");
  expect(workspaceCommand(["add", other], root).code).toBe(1);
  expect(workspaceCommand(["add", dir, "--output"], root).code).toBe(0);
  expect(writeProblems(root, [{ path: join(dir, "draft.md") }])).toEqual([]);
  expect(await shell(root, "git push", dir)).toBe("deny");
  expect(writeProblems(root, [{ path: join(parent, "draft.md") }])).toHaveLength(1);
  write(dir, "nested/.lares/manifest.yaml", "test");
  expect(writeProblems(root, [{ path: join(dir, "nested/note.md") }])).toHaveLength(1);
  if (process.platform !== "win32") {
    symlinkSync(other, join(dir, "alias"));
    expect(writeProblems(root, [{ path: join(dir, "alias/note.md") }])).toHaveLength(1);
  }
  expect(workspaceCommand(["add", dir], root).code).toBe(0);
  expect(await shell(root, "git push", dir)).toBe("allow");
});
test("a time keeps reminder completion, and project milestones appear on the same agenda", async () => {
  const root = vault(true);
  write(
    root,
    "areas/art/status.md",
    "---\ntype: status\narea: art\nsummary: Started\nupdated: 2026-01-01\nmilestone_title: Exhibition\nmilestone_date: 2026-02-01\n---\n",
  );
  write(
    root,
    "reminders.md",
    "---\ntype: registry\nschema: reminders\n---\n|id|date|time|title|status|area|source|\n|---|---|---|---|---|---|---|\n|R-001|2026-02-01|10:30|Call|pending|art|notes|\n",
  );
  const snapshot = buildSnapshot(await readVaultFiles(new BunVaultReader(root)));
  expect(snapshot.issues).toEqual([]);
  const items = agenda(snapshot, { today: "2026-02-01", from: "2026-02-01", to: "2026-02-02" });
  expect(JSON.stringify(items)).toContain("10:30");
  expect(JSON.stringify(items)).toContain("Exhibition");
});
