import { describe, expect, test } from "bun:test";
import { analyzeBash, tokenize } from "../src/index.ts";

const ctx = { vault: "/home/robin/vault", cwd: "/home/robin/vault" };
const decide = (command: string, cwd = ctx.cwd) => analyzeBash(command, { ...ctx, cwd }).decision;

describe("denied", () => {
  const cases = [
    "git push",
    "git push origin main",
    "git -C /home/robin/vault push",
    "GIT_TRACE=1 git push",
    "sudo git push",
    "cd /home/robin/vault && git push",
    "echo ok; git push --force",
    "bash -c 'git push'",
    'sh -c "cd x && git push"',
    "eval git push",
    "echo $(git push)",
    "echo `git push`",
    "git remote add origin https://example.invalid/vault.git",
    "git remote set-url origin https://example.invalid/vault.git",
    "git commit --no-verify -m wip",
    "git commit -nm wip",
    "git commit -n -m wip",
    "git merge --no-verify topic",
    "git config core.hooksPath /tmp/hooks",
    "git config --unset core.hooksPath",
    "git config set core.hooksPath x",
    "git config remote.origin.url https://example.invalid/x.git",
    "git config url.https://example.invalid/.insteadOf x:",
    "git -c core.hooksPath=/dev/null commit -m x",
    "git filter-branch --tree-filter 'rm -f sources/x' HEAD",
    "git filter-repo --path sources/ --invert-paths",
    "rm sources/demo-bank/2026-01.csv",
    "rm -rf sources",
    "rm -rf ./sources/demo-bank",
    "rm -rf /home/robin/vault/sources/demo-bank",
    "rm -rf .",
    "rm -rf *",
    "git rm sources/demo-bank/2026-01.csv",
    "git rm -r --cached sources",
    "mv sources/demo-bank/a.csv sources/demo-bank/b.csv",
    "git mv sources/demo-bank/a.csv archive/a.csv",
    "echo x > sources/demo-bank/a.csv",
    "echo x >> sources/demo-bank/a.csv",
    "cat a 2> sources/demo-bank/err.log",
    "cp new.csv sources/demo-bank/2026-01.csv",
    "tee sources/demo-bank/a.csv < x",
    "sed -i 's/a/b/' sources/demo-bank/a.csv",
    "truncate -s 0 sources/demo-bank/a.csv",
    "rm ../vault/sources/demo-bank/a.csv",
  ];
  for (const command of cases) test(command, () => expect(decide(command)).toBe("deny"));

  test("relative to a subdirectory", () => {
    expect(decide("rm demo-bank/a.csv", "/home/robin/vault/sources")).toBe("deny");
  });
});

describe("allowed", () => {
  const cases = [
    "git status",
    "git log --oneline -5",
    "git diff --cached",
    "git commit -m 'note: update loops'",
    "git commit -am 'update'",
    "git commit -m '-n is not a flag here'",
    "git remote",
    "git remote -v",
    "git remote remove origin",
    "git config --get core.hooksPath",
    "git config get core.hooksPath",
    "git config user.name 'Robin Vale'",
    "git mv sources/_drop/statement.csv sources/demo-bank/2026-01.csv",
    "mv sources/_drop/a.pdf sources/demo-bank/a.pdf",
    "rm sources/_drop/duplicate.csv",
    "cp areas/x.md areas/y.md",
    "cat sources/demo-bank/2026-01.csv",
    "grep -r IBAN sources/",
    "echo x > notes/a.md",
    "ls sources > derived/list.txt",
    "echo 'git push' > notes/howto.md",
    'echo "rm -rf sources"',
    "# git push",
    "bun run lares doctor",
    "rm -rf /tmp/scratch",
    "cat a 2>&1 | head",
    "printf 'sources/x' | wc -c",
  ];
  for (const command of cases) test(command, () => expect(decide(command)).toBe("allow"));
});

test("tokenize keeps quoted text together and splits operators", () => {
  expect(tokenize(`echo "a b" 'c d'&&x`).map((t) => t.value)).toEqual(["echo", "a b", "c d", "&&", "x"]);
});

test("deny decisions explain why", () => {
  const result = analyzeBash("git push", ctx);
  expect(result.decision === "deny" && result.reason).toContain("never pushed");
});

test("only ordinary change approvals may run from an agent terminal", () => {
  const ordinary = `ordinary:${"a".repeat(64)}`;
  const terminal = "a".repeat(64);
  const context = { vault: "/vault", cwd: "/vault" };
  for (const command of [
    "lares upgrade apply --tag v1.2.3 --terminal",
    "lares upgrade apply --tag v1.2.3",
    `lares upgrade apply --approve ${terminal}`,
    "bun run lares upgrade apply --terminal",
    "bun --config=.lares/app/bunfig.toml .lares/app/cli/src/main.ts reset-app apply --terminal",
    ".lares/bin/lares reset-app apply --full --terminal",
    "lares setup --commit 0123456789abcdef0123456789abcdef01234567",
  ])
    expect(analyzeBash(command, context).decision).toBe("deny");
  expect(analyzeBash(`lares upgrade apply --approve ${ordinary}`, context).decision).toBe("allow");
  expect(analyzeBash("lares upgrade plan --tag v1.2.3", context).decision).toBe("allow");
});
