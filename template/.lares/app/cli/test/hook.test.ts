import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { commitMessage, type HookDecision, hook } from "../src/hook.ts";
import { run } from "../src/main.ts";
import { runProcess } from "../src/process.ts";
import { readTurnState } from "../src/turn-state.ts";
import { git, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function vault(): string {
  const v = tempVault();
  cleanups.push(v.cleanup);
  write(v.dir, "notes/existing.md", "# Existing\n");
  git(v.dir, "add", "-A");
  git(v.dir, "commit", "-q", "-m", "init");
  return v.dir;
}

async function call(dir: string, event: string, input: object): Promise<HookDecision> {
  const result = await hook(event, JSON.stringify(input), { vault: dir });
  expect(result.code).toBe(0);
  return JSON.parse(result.out) as HookDecision;
}

const IBAN = "DE44500105175407324931";

describe("pre-write", () => {
  test("allows ordinary writes", async () => {
    expect(await call(vault(), "pre-write", { writes: [{ path: "notes/a.md", content: "# A\n" }] })).toEqual({
      decision: "allow",
    });
  });

  test("denies secrets without echoing them", async () => {
    const decision = await call(vault(), "pre-write", { writes: [{ path: "notes/a.md", content: `iban ${IBAN}` }] });
    expect(decision.decision).toBe("deny");
    const reason = decision.decision === "deny" ? decision.reason : "";
    expect(reason).toContain("notes/a.md:1:6 secret.iban");
    expect(reason).not.toContain(IBAN.slice(2));
  });

  test("denies writes to the backup status file, which doctor trusts; other state files stay writable", async () => {
    const dir = vault();
    const status = await call(dir, "pre-write", {
      writes: [{ path: ".lares/state/backup-status.json", content: '{"version":1,"targets":{}}' }],
    });
    expect(status.decision === "deny" && status.reason).toContain("written only by `lares backup`");
    expect(
      (await call(dir, "pre-write", { writes: [{ path: ".lares/state/notes.json", content: "{}" }] })).decision,
    ).toBe("allow");
  });

  test("denies writes to framework code, which the secret scan does not cover", async () => {
    const dir = vault();
    const iban = ["DE44", "5001", "0517", "5407", "3249", "31"].join("");
    const lock = await call(dir, "pre-write", { writes: [{ path: ".lares/upstream.lock", content: "files: {}" }] });
    expect(lock.decision === "deny" && lock.reason).toContain("written only by /setup");
    for (const path of [".lares/app/cli/src/main.ts", ".lares/app/new-file.ts", ".lares/app"]) {
      const decision = await call(dir, "pre-write", { writes: [{ path, content: `const x = "${iban}";` }] });
      expect(decision.decision).toBe("deny");
      expect(decision.decision === "deny" && decision.reason).toContain("lares upgrade");
    }
    expect(
      (await call(dir, "pre-write", { writes: [{ path: ".lares/schemas/types/trip.schema.json", content: "{}" }] }))
        .decision,
    ).toBe("allow");
    expect((await call(dir, "pre-write", { writes: [{ path: ".lares/application.md", content: "x" }] })).decision).toBe(
      "allow",
    );
  });

  test("denies sources outside _drop, .git and paths outside the vault", async () => {
    const dir = vault();
    for (const path of ["sources/demo-bank/a.csv", ".git/config", "../elsewhere.md", "/etc/hosts"]) {
      expect((await call(dir, "pre-write", { writes: [{ path, content: "x" }] })).decision).toBe("deny");
    }
    expect((await call(dir, "pre-write", { writes: [{ path: "sources/_drop/a.csv", content: "x" }] })).decision).toBe(
      "allow",
    );
    expect(
      (await call(dir, "pre-write", { writes: [{ path: join(dir, "notes/abs.md"), content: "x" }] })).decision,
    ).toBe("allow");
  });
});

describe("pre-bash", () => {
  test("denies push and allows status", async () => {
    const dir = vault();
    expect((await call(dir, "pre-bash", { command: "git push" })).decision).toBe("deny");
    expect((await call(dir, "pre-bash", { command: "git status" })).decision).toBe("allow");
    expect((await call(dir, "pre-bash", { command: "rm demo-bank/a.csv", cwd: "sources" })).decision).toBe("deny");
  });
});

describe("post-write and turn-end", () => {
  test("records paths and gives contract feedback for them", async () => {
    const dir = vault();
    write(dir, "loops.md", "---\ntype: registry\nschema: nope\n---\n");
    const decision = await call(dir, "post-write", { paths: ["loops.md"] });
    expect(decision.decision === "allow" && decision.feedback).toContain("registry.unknown-schema");
    expect(JSON.parse(readFileSync(join(dir, ".lares/state/turn.json"), "utf8")).paths).toEqual(["loops.md"]);
    expect(readFileSync(join(dir, ".lares/state/.gitignore"), "utf8")).toContain("*");
  });

  test("commits only the recorded paths; the user's own edits stay out", async () => {
    const dir = vault();
    write(dir, "notes/agent.md", "# Agent\n");
    write(dir, "notes/existing.md", "# Edited by the user\n");
    write(dir, "notes/user-staged.md", "# Staged by the user\n");
    git(dir, "add", "notes/user-staged.md");
    await call(dir, "post-write", { paths: ["notes/agent.md"] });

    expect(await call(dir, "turn-end", {})).toEqual({
      decision: "done",
      context: "Committed: lares: update notes/agent.md",
    });
    expect(git(dir, "show", "--name-only", "--format=%s", "HEAD").trim().split("\n")).toEqual([
      "lares: update notes/agent.md",
      "",
      "notes/agent.md",
    ]);
    const status = git(dir, "status", "--porcelain");
    expect(status).toContain(" M notes/existing.md");
    expect(status).toContain("A  notes/user-staged.md");
    expect(status).not.toContain(".lares/state");
    expect(await call(dir, "turn-end", {})).toEqual({ decision: "done" });
  });

  test("the agent's name is a trailer (ADR 0017); an unexpected name is left out", async () => {
    const dir = vault();
    write(dir, "notes/a.md", "# A\n");
    await call(dir, "post-write", { paths: ["notes/a.md"] });
    await call(dir, "turn-end", { agent: "claude-code" });
    expect(git(dir, "log", "-1", "--format=%B").trim()).toBe("lares: update notes/a.md\n\nLares-Agent: claude-code");
    write(dir, "notes/b.md", "# B\n");
    await call(dir, "post-write", { paths: ["notes/b.md"] });
    await call(dir, "turn-end", { agent: "x\nSigned-off-by: someone" });
    expect(git(dir, "log", "-1", "--format=%B").trim()).toBe("lares: update notes/b.md");
  });

  test("a blocked commit continues the turn at most twice, stages nothing, and the agent's fix commits", async () => {
    const dir = vault();
    write(
      dir,
      ".lares/hooks/pre-commit",
      "#!/bin/sh\nif git grep --cached -q BAD; then echo 'blocked: BAD found' >&2; exit 1; fi\n",
    );
    chmodSync(join(dir, ".lares/hooks/pre-commit"), 0o755);
    write(dir, "notes/agent.md", "BAD\n");
    await call(dir, "post-write", { paths: ["notes/agent.md"] });

    const first = await call(dir, "turn-end", { continued: false });
    expect(first.decision).toBe("continue");
    expect(first.decision === "continue" && first.reason).toContain("blocked: BAD found");
    expect((await call(dir, "turn-end", { continued: true })).decision).toBe("continue");
    const last = await call(dir, "turn-end", { continued: true });
    expect(last.decision).toBe("done");
    expect(last.decision === "done" && last.reason).toContain(
      "Nothing was committed after 2 retries, and nothing was staged",
    );
    expect(git(dir, "status", "--porcelain")).toContain("?? notes/agent.md");
    expect(git(dir, "log", "--format=%s").trim()).toBe("init");

    // A new turn starts with fresh retries; the agent's fix (a new write) commits.
    expect((await call(dir, "turn-end", { continued: false })).decision).toBe("continue");
    write(dir, "notes/agent.md", "fixed\n");
    await call(dir, "post-write", { paths: ["notes/agent.md"] });
    expect((await call(dir, "turn-end", { continued: true })).decision).toBe("done");
    expect(git(dir, "log", "-1", "--format=%s").trim()).toBe("lares: update notes/agent.md");
    expect(git(dir, "status", "--porcelain")).not.toContain("notes/agent.md");
  });

  test("after a blocked commit, what the user stages or edits is never committed as the agent's (LARES-074)", async () => {
    // Codex's retries.sh: restage (the user stages their line) and unstaged (the user only edits the file).
    for (const mode of ["restage", "unstaged"] as const) {
      const dir = vault();
      const head = git(dir, "log", "-1", "--format=%s").trim();
      write(dir, ".lares/hooks/pre-commit", "#!/bin/sh\necho 'review rejected' >&2\nexit 1\n");
      chmodSync(join(dir, ".lares/hooks/pre-commit"), 0o755);
      write(dir, "notes/existing.md", "# Existing\nagent\n");
      await call(dir, "post-write", { paths: ["notes/existing.md"] });
      expect((await call(dir, "turn-end", { agent: "codex" })).decision).toBe("continue");
      expect(git(dir, "diff", "--cached", "--name-only")).toBe("");
      write(dir, "notes/existing.md", "# Existing\nagent\nowner\n");
      if (mode === "restage") git(dir, "add", "notes/existing.md");
      write(dir, ".lares/hooks/pre-commit", "#!/bin/sh\nexit 0\n");
      const retry = await call(dir, "turn-end", { agent: "codex", continued: true });
      expect(retry.decision === "done" && retry.reason).toContain(
        mode === "restage" ? "also had changes the user staged" : "changed after the agent last wrote it",
      );
      expect(git(dir, "log", "-1", "--format=%s").trim()).toBe(head);
      if (mode === "restage") expect(git(dir, "show", ":notes/existing.md")).toContain("owner");
    }
  });

  test("a failing Git read means 'couldn't tell', never 'the user staged it' (LARES-074)", async () => {
    // Codex's more.ts post-add-read-fails: a failed read made the agent's own staging look like the user's.
    const dir = vault();
    write(dir, "notes/agent.md", "# Agent\n");
    await call(dir, "post-write", { paths: ["notes/agent.md"] });
    const result = await hook("turn-end", "{}", {
      vault: dir,
      run: async (cmd, opts) =>
        cmd.includes("--quiet") && cmd.includes("--cached") && !cmd.includes("HEAD")
          ? { code: 128, stdout: "", stderr: "synthetic read failure" }
          : runProcess(cmd, opts),
    });
    const decision = JSON.parse(result.out) as HookDecision;
    expect(decision.decision === "done" && decision.reason).toContain("couldn't tell who staged notes/agent.md");
    expect(decision.decision === "done" && decision.reason).not.toContain("the user staged");
    expect(readTurnState(dir).paths).toEqual(["notes/agent.md"]);
    expect(git(dir, "status", "--porcelain")).toContain("?? notes/agent.md");
    expect(await call(dir, "turn-end", {})).toEqual({
      decision: "done",
      context: "Committed: lares: update notes/agent.md",
    });
  });

  test("a blocked commit leaves the real index exactly as it was, whatever the user staged (LARES-074)", async () => {
    // Codex's overlap073.sh, without the synchronised race: the user stages another file while the turn ends.
    const dir = vault();
    write(dir, "notes/user.md", "# User\n");
    git(dir, "add", "notes/user.md");
    write(dir, "notes/agent.md", "# Agent\n");
    await call(dir, "post-write", { paths: ["notes/agent.md"] });
    const before = git(dir, "ls-files", "-s");
    const result = await hook("turn-end", "{}", {
      vault: dir,
      run: async (cmd, opts) =>
        cmd.includes("commit") ? { code: 1, stdout: "", stderr: "synthetic commit failure" } : runProcess(cmd, opts),
    });
    expect(JSON.parse(result.out).decision).toBe("continue");
    expect(git(dir, "ls-files", "-s")).toBe(before);
    expect(readdirSync(join(dir, ".git")).filter((f) => f.startsWith("lares-turn-index"))).toEqual([]);
  });

  test("a blocked deletion stays pending until it commits, also under the other Unicode form (LARES-074)", async () => {
    // Codex's retries.sh delete and more.ts retry-delete / nfd-delete.
    const forms = process.platform === "darwin" ? (["NFC", "NFD"] as const) : (["NFC"] as const);
    for (const form of forms) {
      const dir = vault();
      const name = "notes/café.md".normalize("NFC");
      write(dir, name, "# Notes\n");
      git(dir, "add", name);
      git(dir, "commit", "-q", "-m", "seed");
      write(dir, ".lares/hooks/pre-commit", "#!/bin/sh\necho blocked >&2\nexit 1\n");
      chmodSync(join(dir, ".lares/hooks/pre-commit"), 0o755);
      rmSync(join(dir, name));
      await call(dir, "post-write", { paths: [name.normalize(form)] });
      expect((await call(dir, "turn-end", {})).decision).toBe("continue");
      expect(git(dir, "diff", "--cached", "--name-only")).toBe("");
      expect(readTurnState(dir).paths).toEqual([name.normalize(form)]);
      write(dir, ".lares/hooks/pre-commit", "#!/bin/sh\nexit 0\n");
      expect(await call(dir, "turn-end", { continued: true })).toMatchObject({ decision: "done" });
      expect(git(dir, "log", "-1", "--format=%s").trim()).toStartWith("lares: update notes/caf");
      expect(git(dir, "ls-files", "notes")).not.toContain("caf");
      expect(git(dir, "status", "--porcelain")).toBe("");
    }
  });

  test("a held file the user commits, then edits again, is not committed as the agent's (LARES-074)", async () => {
    // Codex's more.ts user-committed-held.
    const dir = vault();
    write(dir, "notes/existing.md", "# Existing\nowner staged\n");
    git(dir, "add", "notes/existing.md");
    write(dir, "notes/existing.md", "# Existing\nowner staged\nagent\n");
    await call(dir, "post-write", { paths: ["notes/existing.md"] });
    expect((await call(dir, "turn-end", {})).decision).toBe("done");
    git(dir, "commit", "-q", "-m", "owner");
    write(dir, "notes/existing.md", "# Existing\nowner staged\nagent\nowner after commit\n");
    const later = await call(dir, "turn-end", {});
    expect(later.decision === "done" && later.reason).toContain("changed after the agent last wrote it");
    expect(git(dir, "log", "-1", "--format=%s").trim()).toBe("owner");
    expect(readTurnState(dir).paths).toEqual([]);
  });

  // macOS returns a name in NFC or NFD (core.precomposeunicode); elsewhere the two forms are different files.
  test.skipIf(process.platform !== "darwin")(
    "a file the user staged is held whatever Unicode form the agent reports its name in (LARES-073)",
    async () => {
      // Codex's unicode.sh and stagedonly.sh: the agent reports café.md in NFD, Git lists it in NFC.
      for (const mode of ["blocked", "allowed", "staged-only"] as const) {
        const dir = vault();
        const nfc = "notes/café.md".normalize("NFC");
        write(dir, nfc, "# Notes\n");
        git(dir, "add", nfc);
        git(dir, "commit", "-q", "-m", "seed");
        write(dir, nfc, "# Notes\nOWNER\n");
        git(dir, "add", nfc);
        write(dir, nfc, mode === "staged-only" ? "# Notes\nAGENT\n" : "# Notes\nOWNER\nAGENT\n");
        if (mode !== "allowed") {
          write(dir, ".lares/hooks/pre-commit", "#!/bin/sh\necho blocked >&2\nexit 1\n");
          chmodSync(join(dir, ".lares/hooks/pre-commit"), 0o755);
        }
        await call(dir, "post-write", { paths: [nfc.normalize("NFD")] });
        const end = await call(dir, "turn-end", { agent: "codex" });
        expect(end.decision === "done" && end.reason).toContain("also had changes the user staged");
        expect(git(dir, "show", `:${nfc}`)).toBe("# Notes\nOWNER\n");
        expect(git(dir, "log", "-1", "--format=%s").trim()).toBe("seed");
      }
    },
  );

  test("a file the user staged changes in is left out of the automatic commit, with the reason (S5)", async () => {
    const dir = vault();
    write(dir, "notes/existing.md", "# Existing\nStaged by the user\n");
    git(dir, "add", "notes/existing.md");
    write(dir, "notes/existing.md", "# Existing\nStaged by the user\nAgent edit\n");
    write(dir, "notes/agent.md", "# Agent\n");
    await call(dir, "post-write", { paths: ["notes/existing.md", "notes/agent.md"] });
    const end = await call(dir, "turn-end", { agent: "codex" });
    expect(end).toMatchObject({ decision: "done", context: "Committed: lares: update notes/agent.md" });
    expect(end.decision === "done" && end.reason).toContain("notes/existing.md also had changes the user staged");
    expect(git(dir, "show", "HEAD:notes/existing.md")).toBe("# Existing\n");
    expect(git(dir, "diff", "--cached", "--name-only").trim()).toBe("notes/existing.md");
    // Once the user commits their staged change, a later turn commits the agent's edit.
    git(dir, "commit", "-q", "-m", "user change");
    const later = await call(dir, "turn-end", {});
    expect(later).toEqual({ decision: "done", context: "Committed: lares: update notes/existing.md" });
    expect(git(dir, "show", "HEAD:notes/existing.md")).toContain("Agent edit");
  });

  test("ignored paths are left out even with literal pathspecs; a failing Git command is a failure (S6)", async () => {
    const dir = vault();
    write(dir, ".gitignore", "derived/\n");
    git(dir, "add", ".gitignore");
    git(dir, "commit", "-q", "-m", "ignore derived");
    write(dir, "derived/example.txt", "generated\n");
    write(dir, "notes/agent.md", "# Agent\n");
    await call(dir, "post-write", { paths: ["derived/example.txt", "notes/agent.md"] });
    expect(await call(dir, "turn-end", {})).toEqual({
      decision: "done",
      context: "Committed: lares: update notes/agent.md",
    });
    expect(git(dir, "status", "--porcelain")).toBe("");

    write(dir, "notes/b.md", "# B\n");
    await call(dir, "post-write", { paths: ["notes/b.md"] });
    const broken = await hook("turn-end", "{}", {
      vault: dir,
      run: async (cmd) =>
        cmd.includes("check-ignore") ? { code: 128, stdout: "", stderr: "fatal: something went wrong" } : null,
    });
    const decision = JSON.parse(broken.out) as HookDecision;
    expect(decision.decision).toBe("done");
    expect(decision.decision === "done" && decision.reason).toContain("couldn't tell who staged notes/b.md");
    const failing = await hook("turn-end", "{}", {
      vault: dir,
      run: async (cmd) =>
        cmd.includes("check-ignore")
          ? { code: 128, stdout: "", stderr: "fatal: something went wrong" }
          : { code: 0, stdout: "notes/b.md\0", stderr: "" },
    });
    const reason = (JSON.parse(failing.out) as HookDecision & { reason?: string }).reason;
    expect(reason).toContain(
      "couldn't check whether Git ignores notes/b.md (`git check-ignore` exit 128: fatal: something went wrong)",
    );
    expect(git(dir, "log", "-1", "--format=%s").trim()).toBe("lares: update notes/agent.md");
    expect(readTurnState(dir).paths).toEqual(["notes/b.md"]);
  });

  test("a recorded file that was deleted is committed as a deletion; vanished new files are dropped", async () => {
    const dir = vault();
    git(dir, "rm", "-q", "--cached", "notes/existing.md");
    git(dir, "commit", "-q", "-m", "untrack");
    write(dir, "notes/existing.md", "x");
    git(dir, "add", "notes/existing.md");
    git(dir, "commit", "-q", "-m", "track");
    Bun.spawnSync(["rm", join(dir, "notes/existing.md")]);
    await call(dir, "post-write", { paths: ["notes/existing.md", "notes/never-existed.md"] });
    expect((await call(dir, "turn-end", {})).decision).toBe("done");
    expect(existsSync(join(dir, "notes/existing.md"))).toBe(false);
    expect(git(dir, "show", "--name-status", "--format=", "HEAD").trim()).toBe("D\tnotes/existing.md");
  });
});

describe("session-start", () => {
  test("preserves the vault id and reports a separate display label", async () => {
    const dir = vault();
    const file = ".lares/manifest.yaml";
    write(dir, file, `${readFileSync(join(dir, file), "utf8")}dashboard: {app_name: Atelier}\n`);
    const result = await call(dir, "session-start", {});
    expect(result.decision === "allow" && result.context).toContain('Lares vault "test"');
    expect(result.decision === "allow" && result.context).toContain('"Atelier"');
  });
  test("summarizes the vault", async () => {
    const decision = await call(vault(), "session-start", {});
    expect(decision.decision === "allow" && decision.context).toMatch(
      /^Lares vault "test"; \d{4}-\d{2}-\d{2}: 0 overdue, 0 to review, 0 today \(lares today\); data issues:/,
    );
  });
});

describe("protocol", () => {
  test("malformed input and unknown events exit 2", async () => {
    const dir = vault();
    expect((await hook("pre-write", "not json", { vault: dir })).code).toBe(2);
    expect((await hook("pre-write", "[]", { vault: dir })).code).toBe(2);
    expect((await hook("nope", "{}", { vault: dir })).code).toBe(2);
    expect((await run(["hook"], dir, async () => "{}")).code).toBe(2);
  });

  test("the CLI reads the event from stdin", async () => {
    const dir = vault();
    const result = await run(["hook", "pre-bash", "--vault", dir], dir, async () => '{"command":"git push"}');
    expect(JSON.parse(result.out).decision).toBe("deny");
  });

  test("commit messages are deterministic", () => {
    expect(commitMessage(["private/entry.md"])).toBe("lares: update private notes");
    expect(commitMessage(["loops.md"])).toBe("lares: update loops.md");
    expect(commitMessage(["areas/media-log/data/games.csv", "areas/media-log/status.md", "loops.md"])).toBe(
      "lares: update 3 files (areas/media-log, loops.md)",
    );
  });
});

describe("skills and the pre-write hook agree (N2)", () => {
  test("a vault path a skill names that the hook refuses is always left to the user", async () => {
    const { readdirSync } = await import("node:fs");
    const skills = join(import.meta.dir, "../../../skills");
    const dir = vault();
    const refused: string[] = [];
    for (const skill of readdirSync(skills)) {
      const text = readFileSync(join(skills, skill, "SKILL.md"), "utf8");
      for (const path of new Set(
        [...text.matchAll(/`(\.?[a-z][\w.-]*\/[\w./-]*\.(?:md|csv|yaml|json))`/g)].map((m) => m[1] as string),
      )) {
        const decision = await call(dir, "pre-write", { writes: [{ path, content: "# Note\n" }] });
        if (decision.decision !== "deny") continue;
        refused.push(path);
        for (const line of text.split("\n").filter((l) => l.includes(`\`${path}\``)))
          expect(`${skill}: ${line}`).toMatch(/the user records it/);
      }
    }
    expect(refused).toContain(".lares/app/CUSTOM.md");
  });
});
