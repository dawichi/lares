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

describe("an empty argument is not a path (issue #3)", () => {
  const root = "/home/robin/vault";
  // macOS: `sed -i ''` means "no backup file". The empty argument used to count as the vault root.
  const allowed = [
    "sed -i '' 's/draft/final/' areas/home/status.md",
    `sed -i "" 's/draft/final/' areas/home/status.md`,
    "sed -i '' -e 's/a/b/' -e 's/c/d/' -- areas/home/status.md",
    "sed -i '' \\\n  's/a/b/' \\\n  areas/home/status.md",
    "sed -i '' 's/draft/final/' /tmp/x.md",
    "sed -i '' 's/a/b/' sources/_drop/a.csv",
    `bash -c "sed -i '' s/a/b/ areas/x.md"`,
    "cat > notes/howto.md <<'EOF'\nsed -i '' 's/a/b/' areas/x.md\nEOF",
    "rm -f '' /tmp/x.md",
    "rm -f /tmp/x.md \\\n  /tmp/y.md",
    "rm -f /tmp/x.md \\\n",
  ];
  for (const command of allowed) test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));

  const denied = [
    "sed -i '' 's/a/b/' sources/demo-bank/a.csv",
    `sed -i "" 's/a/b/' sources/demo-bank/a.csv`,
    "sed -i'' 's/a/b/' sources/demo-bank/a.csv",
    "sed -i '' 's/a/b/' areas/x.md sources/demo-bank/a.csv",
    `sed -i '' 's/a/b/' "sources/demo-bank/a.csv"`,
    "sed -i '' 's/a/b/' ''sources/demo-bank/a.csv",
    "sed -i '' 's/a/b/' sour''ces/demo-bank/a.csv",
    "sed -i '' 's/a/b/' \\\n  sources/demo-bank/a.csv",
    "sed -i '' 's/a/b/' sour\\\nces/demo-bank/a.csv",
    "sed -i '' 's/a/b/' sources",
    "sed -i '' 's/a/b/' sources/*",
    "sed -i '' 's/a/b/' *",
    "sed -i '' 's/a/b/' ./*",
    "sed -i '' 's/a/b/' .",
    "sed -i '' 's/a/b/' ''.",
    "sed -i '' 's/a/b/' ./",
    `sed -i '' 's/a/b/' ${root}`,
    `sed -i '' 's/a/b/' "${root}/"`,
    `sed -i '' 's/a/b/' ${root}/*`,
    `bash -c "sed -i '' s/a/b/ sources/demo-bank/a.csv"`,
    "perl -pi -e 's/a/b/' '' sources/demo-bank/a.csv",
    "rm -rf '' .",
    "rm -rf '' sources",
    "truncate -s 0 '' sources/demo-bank/a.csv",
    "mv '' sources/demo-bank/a.csv archive/",
    "mv sources/demo-bank/a.csv ''",
    "echo x | tee '' sources/demo-bank/a.csv",
    "echo x > \\\n sources/demo-bank/a.csv",
    // A line continuation adds no argument: the destination is still the last real one.
    "cp new.csv sources/demo-bank/a.csv \\\n",
    "cp new.csv sources/demo-bank/a.csv \\\n  && ls",
    "ln -sf /tmp/x sources/demo-bank/a.csv \\\n",
  ];
  for (const command of denied) test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));

  // A shell drops a line continuation inside double quotes too.
  const quoted = [
    `rm "sour\\\nces/demo-bank/a.csv"`,
    `cp new.csv "sources\\\n/demo-bank/a.csv"`,
    `sed -i '' 's/a/b/' "\\\nsources/demo-bank/a.csv"`,
    `git rm "sour\\\nces/demo-bank/a.csv"`,
  ];
  for (const command of quoted) test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));

  // `cp` and `git mv` do read an empty path as the current folder, and so did `git rm` before Git 2.16.
  const currentFolder = ["cp /tmp/a.csv ''", "git mv '' ../archive", "git rm -r ''", "git rm -r --cached ''"];
  for (const command of currentFolder) {
    test(`denied as the current folder: ${command}`, () => {
      expect(decide(command)).toBe("deny");
      expect(decide(command, `${root}/sources/demo-bank`)).toBe("deny");
    });
  }
  test("the current folder of cp and git may be an ordinary one", () => {
    expect(decide("cp /tmp/a.md ''", `${root}/areas/home`)).toBe("allow");
    expect(decide("git mv '' ../garden", `${root}/areas/home`)).toBe("allow");
  });

  test("from inside sources/, only the named files count", () => {
    const cwd = `${root}/sources/demo-bank`;
    expect(decide("rm -f '' ../../areas/x.md", cwd)).toBe("allow");
    expect(decide("rm -f '' a.csv", cwd)).toBe("deny");
    expect(decide("sed -i '' 's/a/b/' a.csv", cwd)).toBe("deny");
  });
});

describe("sed -I edits in place too (macOS)", () => {
  for (const command of [
    "sed -I '' 's/a/b/' sources/demo-bank/a.csv",
    "sed -I.bak 's/a/b/' sources/demo-bank/a.csv",
    "sed -nI '' 's/a/b/p' sources/demo-bank/a.csv",
    "sed -E -I '' -e 's/a/b/' sources/*",
    "sed -I '' 's/a/b/' .",
  ])
    test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));
  for (const command of [
    "sed -I '' 's/a/b/' areas/home/status.md",
    "sed -I.bak 's/a/b/' sources/_drop/a.csv",
    // Reading is allowed, and perl's -I adds a library folder.
    "sed -n 's/a/b/Ip' sources/demo-bank/a.csv",
    "perl -I tools -ne 'print' sources/demo-bank/a.csv",
  ])
    test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));
});

describe("protected paths are compared the way a case-insensitive file system resolves them", () => {
  for (const command of [
    "rm Sources/demo-bank/a.csv",
    "rm SOURCES/demo-bank/a.csv",
    "rm sources./demo-bank/a.csv",
    "rm /home/robin/VAULT/sources/demo-bank/a.csv",
    "rm sources/_DROP/../demo-bank/a.csv",
    "rm sources/_Drop/a.csv",
    "RM sources/demo-bank/a.csv",
    "/bin/Rm sources/demo-bank/a.csv",
    "rm.exe sources/demo-bank/a.csv",
    "GIT push",
  ])
    test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));
  test("the drop folder, written exactly, stays writable", () => {
    expect(decide("rm sources/_drop/a.csv")).toBe("allow");
    expect(decide("rm Sources/_drop/a.csv")).toBe("allow");
    expect(decide("rm areas/Sources/a.md")).toBe("allow");
  });
});

describe("globs that can reach sources/", () => {
  for (const command of [
    "rm -rf s*",
    "rm -rf s*/demo-bank",
    "rm [sS]ources/demo-bank/a.csv",
    "rm sour?es/demo-bank/a.csv",
    "rm {sources,areas}/demo-bank/a.csv",
    "rm */demo-bank/a.csv",
    "rm sources/_dro?/a.csv",
  ])
    test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));
  for (const command of ["rm a*", "rm areas/*/old.md", "rm sources/_drop/*", "rm */_drop/a.csv"])
    test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));
});

describe("wrappers with options, and commands run by other commands", () => {
  for (const command of [
    "sudo -u root rm sources/demo-bank/a.csv",
    "sudo --user root rm sources/demo-bank/a.csv",
    "sudo -E -u root -- rm sources/demo-bank/a.csv",
    "doas -u root rm sources/demo-bank/a.csv",
    "env -u HOME rm sources/demo-bank/a.csv",
    "env -C /home/robin/vault rm sources/demo-bank/a.csv",
    "env -S 'rm sources/demo-bank/a.csv'",
    "env --split-string='git push'",
    "nice -n 5 rm sources/demo-bank/a.csv",
    "timeout 5 rm sources/demo-bank/a.csv",
    "timeout -s KILL 5 rm sources/demo-bank/a.csv",
    "stdbuf -o L sed -i s/a/b/ sources/demo-bank/a.csv",
    "ionice -c 3 rm sources/demo-bank/a.csv",
    "taskset 0x1 rm sources/demo-bank/a.csv",
    "flock /tmp/x.lock rm sources/demo-bank/a.csv",
    "flock -c 'rm sources/demo-bank/a.csv' /tmp/x.lock",
    "su -c 'git push' robin",
    "script -q -c 'rm sources/demo-bank/a.csv' /dev/null",
    "busybox rm sources/demo-bank/a.csv",
    "watch -n 1 rm sources/demo-bank/a.csv",
    "xargs -n 1 rm sources/demo-bank/a.csv",
    "echo sources/demo-bank/a.csv | xargs rm",
    "find sources -name '*.csv' | xargs rm -f",
  ])
    test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));
  for (const command of [
    "sudo -u robin ls sources/demo-bank",
    "timeout 5 cat sources/demo-bank/a.csv",
    "ls | xargs rm",
    "find areas -name '*.tmp' | xargs rm",
    "env -S 'echo hi'",
  ])
    test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));
});

describe("paths resolved where the command runs them", () => {
  for (const command of [
    "git -C sources rm demo-bank/a.csv",
    "git -C sources/demo-bank mv a.csv b.csv",
    "cd sources && rm demo-bank/a.csv",
    "cd sources/demo-bank; sed -i s/a/b/ a.csv",
    "cd areas && cd ../sources && rm demo-bank/a.csv",
    "pushd sources/demo-bank && rm a.csv",
    // A `cd` that fails leaves the command where it was: both folders count.
    "cd nowhere; rm sources/demo-bank/a.csv",
  ])
    test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));
  for (const command of ["git -C areas rm old.md", "cd areas && rm demo-bank/a.csv", "cd sources/_drop && rm a.csv"])
    test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));
});

describe("find, dd and rsync", () => {
  for (const command of [
    "find sources -delete",
    "find sources/demo-bank -name '*.csv' -delete",
    "find . -name a.csv -delete",
    "find sources -exec rm {} \\;",
    "find sources -type f -exec rm -f {} +",
    "find sources -execdir shred -u {} \\;",
    "find areas -fprint sources/demo-bank/a.csv",
    "dd if=/dev/zero of=sources/demo-bank/a.csv",
    "rsync -a /tmp/x/ sources/demo-bank/",
    "rsync -a --remove-source-files sources/demo-bank/ /tmp/out/",
    "rsync -a --delete /tmp/empty/ sources/",
  ])
    test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));
  for (const command of [
    "find sources -name '*.csv'",
    "find sources -exec cat {} \\;",
    // The starting point is deleted too: sources/_drop itself stays, like `rm -r sources/_drop`.
    "find sources/_drop/2026 -name '*.tmp' -delete",
    "find areas -delete",
    "dd if=sources/demo-bank/a.csv of=/tmp/copy.csv",
    "rsync -a sources/ /tmp/backup/",
  ])
    test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));
});

test("tokenize keeps empty arguments and drops line continuations", () => {
  const values = (command: string) => tokenize(command).map((t) => t.value);
  expect(values(`sed -i '' "" x`)).toEqual(["sed", "-i", "", "", "x"]);
  expect(values("a \\\n b\\\nc \\\n")).toEqual(["a", "bc"]);
  expect(values(`a "b\\\nc" "\\\n"`)).toEqual(["a", "bc", ""]);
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
