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
    "git mv sources/_drop/statement.csv areas/demo-bank/2026-01.csv",
    "mv sources/_drop/a.pdf areas/demo-bank/a.pdf",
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

describe("destinations under sources/: mv, git mv, cp, install, ln and rsync (v0.6.1)", () => {
  // Whatever is at the destination is replaced, and the hook cannot see the file system: any destination in sources/
  // is refused, whether the file moves from _drop or from anywhere else. `lares file` adds a new document.
  const into = [
    "mv sources/_drop/a.pdf sources/demo-bank/a.pdf",
    "mv /tmp/new.csv sources/demo-bank/a.csv",
    "mv -f /tmp/new.csv sources/demo-bank/a.csv",
    "mv -- /tmp/new.csv sources/demo-bank/a.csv",
    "mv a.pdf sources/demo-bank/",
    "mv a.pdf sources/demo-bank",
    "mv a.pdf b.pdf sources/demo-bank",
    "mv a.pdf sources",
    "mv -S .bak /tmp/new.csv sources/demo-bank/a.csv",
    "mv a.pdf Sources/demo-bank/",
    "mv a.pdf sources/_drop/../demo-bank/",
    "mv a.pdf sour''ces/demo-bank/",
    "mv a.pdf sources/*",
    "mv a.pdf s*/demo-bank/",
    "mv a.pdf /home/robin/vault/sources/demo-bank/",
    // The target-directory forms put the destination first, or in an option.
    "mv -t sources/demo-bank a.pdf",
    "mv a.pdf -t sources/demo-bank",
    "mv -vt sources/demo-bank a.pdf",
    "mv -tsources/demo-bank a.pdf",
    "mv -t=sources/demo-bank a.pdf",
    "mv --target-directory=sources/demo-bank a.pdf",
    "mv --target-directory sources/demo-bank a.pdf",
    "mv --target=sources/demo-bank a.pdf",
    "mv --t sources/demo-bank a.pdf",
    "mv -t sources a.pdf",
    "mv -t sources/demo-bank -- a.pdf",
    "mv -T a.pdf sources/_drop",
    "mv --no-target-directory a.pdf sources/_drop",
    "git mv sources/_drop/statement.csv sources/demo-bank/2026-01.csv",
    "git mv areas/a.md sources/demo-bank/a.md",
    "git mv a.pdf sources/demo-bank/",
    "git mv -k a.pdf sources",
    "git mv -f -v a.pdf sources/demo-bank",
    "git -C sources mv ../areas/a.md .",
    "git -C /home/robin/vault mv a.pdf sources/demo-bank/",
    "git -c core.quotePath=false mv a.pdf sources/demo-bank/",
    "cp -t sources/demo-bank new.csv",
    "cp new.csv -t sources/demo-bank",
    "cp -rt sources/demo-bank new-folder",
    "cp --target-directory=sources/demo-bank new.csv",
    "cp --target-directory sources/demo-bank new.csv",
    "cp -a -- new.csv sources/demo-bank/",
    "cp -S .bak new.csv sources/demo-bank/a.csv",
    "cp new.csv sources/demo-bank",
    "install -t sources/demo-bank new.csv",
    "install -m 644 new.csv sources/demo-bank/a.csv",
    "install -Dm 644 new.csv sources/demo-bank/a.csv",
    "install --target-directory=sources/demo-bank new.csv",
    "ln -t sources/demo-bank /tmp/x",
    "ln -sft sources/demo-bank /tmp/x",
    "ln --target-directory sources/demo-bank /tmp/x",
    "ln -s /tmp/x sources/demo-bank/link",
    "ln -sfn /tmp/x sources/demo-bank",
    "rsync -a /tmp/x/ sources/demo-bank/",
    "rsync -a --delete /tmp/empty/ sources/",
    // Wrapped, repeated and composed commands.
    "sudo mv -t sources/demo-bank a.pdf",
    "bash -c 'mv -t sources/demo-bank a.pdf'",
    "echo hi; mv sources/_drop/a.pdf sources/demo-bank/",
    "ls *.pdf | xargs mv -t sources/demo-bank",
    "find sources/_drop -name '*.pdf' -exec mv -t sources/demo-bank {} +",
    "find sources/_drop -name '*.pdf' -exec cp {} sources/demo-bank/ \\;",
    "cd sources && mv ../areas/a.pdf demo-bank/",
    "cd sources && cp /tmp/a.pdf .",
    "cd sources/demo-bank && mv /tmp/a.pdf .",
    "cd sources/demo-bank && cp -t . /tmp/a.pdf",
    "cd sources/_drop && mv a.pdf ..",
    // `ln` with one operand links it into the current folder.
    "cd sources/demo-bank && ln /tmp/x",
  ];
  for (const command of into) test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));

  // With -t, every operand is moved away from where it was: those under sources/ stay.
  const away = [
    "mv -t areas sources/demo-bank/a.csv",
    "mv -t /tmp sources/demo-bank/a.csv",
    "mv sources/demo-bank/a.csv -t /tmp",
    "mv --target-directory=/tmp sources/demo-bank/a.csv",
    "mv --target-directory /tmp sources/demo-bank/a.csv",
    "mv -t sources/_drop sources/demo-bank/a.csv",
    "git mv sources/demo-bank/a.csv sources/_drop/a.csv",
  ];
  for (const command of away) test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));

  const fine = [
    // The drop folder stays writable, as a file or as the folder a destination names.
    "mv sources/_drop/a.pdf sources/_drop/b.pdf",
    "mv a.pdf sources/_drop/",
    "mv a.pdf sources/_drop",
    "mv a.pdf b.pdf sources/_drop",
    "mv a.pdf sources/_drop/b.pdf",
    "mv -t sources/_drop a.pdf",
    "mv a.pdf -t sources/_drop/",
    "mv --target-directory=sources/_drop a.pdf",
    "mv -f a.pdf sources/_drop",
    "git mv a.pdf sources/_drop/",
    "git mv a.pdf sources/_drop",
    "git mv sources/_drop/a.pdf sources/_drop/2026/a.pdf",
    "cp /tmp/a.pdf sources/_drop",
    "cp /tmp/a.pdf sources/_drop/",
    "cp -t sources/_drop /tmp/a.pdf",
    "cp --target-directory sources/_drop /tmp/a.pdf",
    "install -t sources/_drop /tmp/a.pdf",
    "install -m 644 /tmp/a.pdf sources/_drop/",
    "ln -s /tmp/x sources/_drop/x",
    "ln -s /tmp/x sources/_drop",
    "ln -t sources/_drop /tmp/x",
    "rsync -a /tmp/x/ sources/_drop/",
    "cd sources/_drop && mv a.pdf b.pdf",
    // Leaving the drop folder, or anything outside sources/.
    "mv sources/_drop/a.pdf areas/demo-bank/a.pdf",
    "mv sources/_drop/a.pdf /tmp/",
    "mv -t areas sources/_drop/a.pdf",
    "mv -t /tmp sources/_drop/a.pdf sources/_drop/b.pdf",
    "git mv sources/_drop/a.pdf areas/a.pdf",
    "cp sources/demo-bank/a.csv areas/",
    "cp -t areas sources/demo-bank/a.csv",
    "cp -t areas/x a.md b.md",
    "cp --target-directory=areas/x a.md",
    "install -t areas/x a.md",
    "ln -s ../sources/demo-bank/a.csv areas/link",
    "ln -t areas /tmp/x",
    "mv a b",
    "mv -f -- a.md areas/b.md",
    "mv -S .bak a.md areas/",
    "mv -t areas/x a.md b.md",
    "mv --target-directory areas/x a.md",
    "mv a.md areas/sources/",
    "mv a.md notes/sources",
    "git mv a b",
    "git mv -k a.md areas/",
    "cd areas && mv ../a.md .",
    "rsync -a /tmp/x/ areas/x/",
  ];
  for (const command of fine) test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));

  // GNU options may follow the operands, and an option's value is not an operand: the destination is the last operand.
  const trailing = [
    "cp src sources/fin/a.pdf -S .bak",
    "cp src sources/fin/a.pdf -S.bak",
    "cp src sources/fin/a.pdf -bS .bak",
    "cp src sources/fin/a.pdf -bS.bak",
    "cp -b src sources/fin/a.pdf --suffix .bak",
    "cp -b src sources/fin/a.pdf --suffix=.bak",
    "cp -b src sources/fin/a.pdf --suf .bak",
    "cp --suffix .bak src sources/fin/a.pdf",
    "cp src sources/fin/a.pdf --sparse auto",
    "cp src sources/fin/a.pdf --sparse=auto",
    "cp src sources/fin/a.pdf --sp auto",
    "cp src sources/fin/a.pdf --no-preserve mode",
    "cp src sources/fin/a.pdf --no-preserve=mode",
    "cp src sources/fin/a.pdf --no-pre mode",
    "cp src sources/fin/a.pdf --backup=numbered --suffix .bak",
    "cp a.pdf b.pdf sources/fin -S .bak",
    "cp -a src sources/fin/a.pdf --parents -S .bak -v",
    "install src sources/fin/a.pdf -m 644",
    "install src sources/fin/a.pdf -m644",
    "install src sources/fin/a.pdf -bm 644",
    "install src sources/fin/a.pdf -o root -g staff",
    "install src sources/fin/a.pdf -B .bak",
    "install src sources/fin/a.pdf --mode 644",
    "install src sources/fin/a.pdf --mode=644",
    "install src sources/fin/a.pdf --owner root --group staff",
    "install src sources/fin/a.pdf --strip-program strip",
    "install src sources/fin/a.pdf --strip-program=strip -s",
    "install -m 644 -o root src sources/fin/a.pdf",
    "install -S src sources/fin/a.pdf",
    "ln -f src sources/fin/a.pdf -S x",
    "ln -f src sources/fin/a.pdf -S x -s",
    "ln -sfS x src sources/fin/a.pdf",
    "ln src sources/fin/a.pdf --suffix x",
    "ln src sources/fin/a.pdf --suffix=x --backup",
    "mv src sources/fin/a.pdf -S .bak",
    "mv src sources/fin/a.pdf --suffix .bak",
    "mv --suffix .bak src sources/fin/a.pdf",
    "mv -bS .bak src sources/fin/a.pdf",
    "mv src sources/fin/a.pdf -b --suffix=.bak",
    "sudo cp src sources/fin/a.pdf -S .bak",
    "ls | xargs cp -t sources/fin -S .bak",
    "find areas -name '*.pdf' -exec cp {} sources/fin/ -S .bak \\;",
  ];
  for (const command of trailing) test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));

  // The same trailing options, copying or linking FROM an original, or into the drop folder, are ordinary.
  const trailingFine = [
    "cp sources/fin/a.pdf areas/fin/ -S .bak",
    "cp -b sources/fin/a.pdf areas/fin/a.pdf --suffix .bak",
    "cp sources/fin/a.pdf areas/fin/a.pdf --sparse auto",
    "cp sources/fin/a.pdf areas/fin/a.pdf --no-preserve mode",
    "cp sources/fin/a.pdf sources/fin/b.pdf areas/fin/ -bS .bak",
    "cp sources/fin/a.pdf /tmp/ -bS.bak",
    "cp -t areas/fin sources/fin/a.pdf -S .bak",
    "cp --target-directory=areas/fin sources/fin/a.pdf --sparse auto",
    "install sources/fin/a.pdf areas/fin/a.pdf -m 644",
    "install sources/fin/a.pdf areas/fin/a.pdf --mode 644 --owner robin",
    "ln -f sources/fin/a.pdf areas/fin/a.pdf -S x",
    "ln -s ../../sources/fin/a.pdf areas/fin/a.pdf --suffix x",
    "mv sources/_drop/a.pdf areas/fin/a.pdf -S .bak",
    "mv a.pdf sources/_drop -S .bak",
    "cp a.pdf sources/_drop/ --sparse auto",
    "cp a.pdf sources/_drop -bS .bak",
    "install a.pdf sources/_drop/ -m 644",
    "ln -f a.pdf sources/_drop/b.pdf -S x",
    "mv -t sources/_drop a.pdf -S .bak",
  ];
  for (const command of trailingFine) test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));

  const rsyncDenied = [
    "rsync -a /tmp/x/ sources/fin/ --exclude '*.tmp'",
    "rsync -a /tmp/x/ sources/fin/ --exclude '*.tmp' --include x",
    "rsync -a /tmp/x/ sources/fin/ -e ssh",
    "rsync -a /tmp/x/ sources/fin/ --rsh ssh --timeout 5",
    "rsync -a /tmp/x/ sources/fin/ --bwlimit=100",
    "rsync -a --backup-dir=sources/fin /tmp/x/ /tmp/y/",
    "rsync -a --backup-dir sources/fin /tmp/x/ /tmp/y/",
    "rsync -a --log-file=sources/fin/log.txt /tmp/x/ /tmp/y/",
    "rsync -a -T sources/fin /tmp/x/ /tmp/y/",
    "rsync -a --temp-dir sources/fin /tmp/x/ /tmp/y/",
  ];
  for (const command of rsyncDenied) test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));
  const rsyncFine = [
    "rsync -a sources/fin/ /tmp/backup/ --exclude '*.tmp'",
    "rsync -a sources/fin/ /tmp/backup/ -e ssh",
    "rsync -a --exclude sources/fin /tmp/x/ /tmp/y/",
    "rsync -a --backup-dir=sources/_drop /tmp/x/ /tmp/y/",
    "rsync -a /tmp/x/ sources/_drop/ --exclude '*.tmp'",
    "rsync -a /tmp/x/ areas/fin/ --exclude '*.tmp'",
  ];
  for (const command of rsyncFine) test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));

  test("an original that a trailing option moves away stays protected", () => {
    expect(decide("mv sources/fin/a.pdf /tmp/ -S .bak")).toBe("deny");
    expect(decide("mv sources/fin/a.pdf /tmp/a.pdf --suffix .bak")).toBe("deny");
    expect(decide("mv -S .bak sources/fin/a.pdf /tmp/")).toBe("deny");
    expect(decide("mv -t /tmp sources/fin/a.pdf -S .bak")).toBe("deny");
  });

  // GNU getopt resolves a long option per command: an exact name first, then a prefix of exactly one option. A prefix
  // shared with an option that takes a value (`--st` in cp is --strip-trailing-slashes; install's --strip is exact)
  // must not swallow the next word.
  const longResolved = [
    "cp a sources/area/x --st -S .bak",
    "cp a sources/area/x --strip-trailing-slashes -S .bak",
    "cp a sources/area/x --str -S .bak",
    "install a sources/area/x --strip -m 644",
    "install a sources/area/x --strip -m644 -v",
    "mv a sources/area/x --st -S .bak",
    "mv --st sources/area/f /tmp/out",
    "mv --strip-trailing-slashes sources/area/f /tmp/out",
    "mv --st -- sources/area/f /tmp/out",
    "ln a sources/area/x --sy -S x",
    "cp a sources/area/x --sy -S .bak",
    // Ambiguous (`--s` in cp) or unknown: the command may reject it, but the next word may still be the destination.
    "cp a sources/area/x --s .bak",
    "cp a sources/area/x --frobnicate .bak",
    "mv --frobnicate sources/area/f /tmp/out",
    "mv sources/area/f --frobnicate /tmp/out",
    "mv --frobnicate -S sources/area/f /tmp/out",
    "cp a b --frobnicate -S sources/area/x",
    "mv --frobnicate -- sources/area/f /tmp/out",
    "cp --frobnicate -t areas/x sources/area/y",
  ];
  for (const command of longResolved) test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));
  const longResolvedFine = [
    "cp sources/area/x areas/x/ --st -S .bak",
    "cp --st sources/area/x areas/x/",
    "install sources/area/x areas/x/y --strip -m 644",
    "install sources/area/x areas/x/y --strip-program strip",
    "cp sources/area/x areas/x/ --s .bak",
    "cp sources/area/x areas/x/y --frobnicate .bak",
    "mv drafts/a areas/x/ --st -S .bak",
    "mv --frobnicate -- drafts/a areas/x/",
    "ln -s ../../sources/area/x areas/x/y --sy",
  ];
  for (const command of longResolvedFine) test(`allowed: ${command}`, () => expect(decide(command)).toBe("allow"));

  // rsync (popt) takes long names exactly; these take a required value as the next word.
  const rsyncValues = [
    "rsync -a a sources/area/x --stderr e",
    "rsync -a a sources/area/x --log-format %n",
    "rsync -a a sources/area/x --checksum-seed 1",
    "rsync -a a sources/area/x --copy-as robin",
    "rsync -a a sources/area/x --remote-option --fake-super",
    "rsync -a a sources/area/x --zc zstd",
    "rsync -a a sources/area/x --zl 3",
  ];
  for (const command of rsyncValues) test(`denied: ${command}`, () => expect(decide(command)).toBe("deny"));
  test("rsync with those options copying from an original is ordinary", () => {
    expect(decide("rsync -a sources/area/x /tmp/out --stderr e --zl 3")).toBe("allow");
  });

  test("a folder reached with cd or a working folder: the destination is where the command runs", () => {
    const at = (folder: string) => `${ctx.cwd}/${folder}`;
    expect(decide("cp /tmp/a.pdf .", at("sources/_drop"))).toBe("allow");
    expect(decide("cp -t . /tmp/a.pdf", at("sources/_drop"))).toBe("allow");
    expect(decide("mv /tmp/a.pdf .", at("sources/_drop"))).toBe("allow");
    expect(decide("cp /tmp/a.pdf .", at("sources/demo-bank"))).toBe("deny");
    expect(decide("mv /tmp/a.pdf .", at("sources/demo-bank"))).toBe("deny");
    expect(decide("git mv a.pdf .", at("sources/demo-bank"))).toBe("deny");
    expect(decide("ln /tmp/x", at("sources/demo-bank"))).toBe("deny");
    expect(decide("ln /tmp/x", at("areas"))).toBe("allow");
    expect(decide("mv ../../a.md .", at("areas/home"))).toBe("allow");
  });

  test("moving a file into the vault root is ordinary", () => {
    expect(decide("mv drafts/loops.md .")).toBe("allow");
    expect(decide("mv -t . drafts/loops.md")).toBe("allow");
    expect(decide("git mv drafts/loops.md .")).toBe("allow");
    expect(decide("mv drafts/loops.md /home/robin/vault/")).toBe("allow");
    expect(decide("mv areas/a.md ..", `${ctx.cwd}/areas`)).toBe("allow");
    // Only the root itself: a name that may be `sources` still counts.
    expect(decide("mv drafts/a.md sources")).toBe("deny");
    expect(decide("mv drafts/a.md *")).toBe("deny");
  });

  test("the current folder is where an empty destination goes", () => {
    expect(decide("mv a.md ''", `${ctx.cwd}/areas`)).toBe("allow");
    expect(decide("mv a.md ''", `${ctx.cwd}/sources/demo-bank`)).toBe("deny");
  });

  test("the refusal points at lares file, for new documents only", () => {
    for (const command of [
      "mv sources/_drop/a.pdf sources/demo-bank/a.pdf",
      "git mv sources/_drop/a.pdf sources/demo-bank/a.pdf",
      "mv -t sources/demo-bank a.pdf",
      "cp a.pdf sources/demo-bank/a.pdf",
      "install -t sources/demo-bank a.pdf",
      "ln -s /tmp/a sources/demo-bank/a.pdf",
      "rsync -a a.pdf sources/demo-bank/",
      "echo x > sources/demo-bank/a.csv",
      "echo x | tee sources/demo-bank/a.csv",
      "dd if=/dev/zero of=sources/demo-bank/a.csv",
    ]) {
      const result = analyzeBash(command, ctx);
      const reason = result.decision === "deny" ? result.reason : "";
      expect(reason).toContain("lares file sources/_drop/<name> sources/<area>/<name>");
      expect(reason).toContain("immutable");
      expect(reason).toContain("sources/_drop/");
    }
  });

  test("a deletion or an edit in place is not met with the filing advice", () => {
    for (const command of [
      "rm sources/demo-bank/a.csv",
      "sed -i s/a/b/ sources/demo-bank/a.csv",
      "mv sources/demo-bank/a.csv /tmp",
    ]) {
      const result = analyzeBash(command, ctx);
      expect(result.decision === "deny" && result.reason).not.toContain("lares file");
    }
  });

  test("lares file runs from a shell: its paths are not a copy or a move", () => {
    for (const command of [
      "lares file sources/_drop/a.pdf sources/demo-bank/a.pdf",
      "lares file sources/_drop/a.pdf sources/demo-bank/a.pdf --session s1 --json --vault /home/robin/vault",
      "bun run lares file sources/_drop/a.pdf sources/demo-bank/a.pdf --json",
      "bun --config=.lares/app/bunfig.toml .lares/app/cli/src/main.ts file sources/_drop/a.pdf sources/demo-bank/a.pdf",
      ".lares/bin/lares file sources/_drop/a.pdf sources/demo-bank/a.pdf",
      "/home/robin/vault/.lares/bin/lares file sources/_drop/a.pdf sources/demo-bank/a.pdf --session s1",
      "cd /home/robin/vault && lares file sources/_drop/a.pdf sources/demo-bank/a.pdf",
      "lares file sources/_drop/a.pdf sources/demo-bank/a.pdf && lares doctor",
      "sudo -u robin lares file sources/_drop/a.pdf sources/demo-bank/a.pdf",
    ])
      expect(decide(command)).toBe("allow");
  });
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
