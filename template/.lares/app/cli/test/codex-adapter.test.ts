import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullVault, GIT_ENV, git, LARES_DIR, write } from "./git-vault.ts";

interface Handler {
  type: string;
  command: string;
  timeout: number;
}
type HooksJson = { hooks: Record<string, { matcher?: string; hooks: Handler[] }[]> };

const HOOKS = (await Bun.file(join(LARES_DIR, "adapters/codex/hooks.json")).json()) as HooksJson;

function handler(event: string, tool?: string): Handler {
  const group = HOOKS.hooks[event]?.find((g) => tool === undefined || new RegExp(g.matcher ?? "").test(tool));
  const found = group?.hooks[0];
  if (found === undefined) throw new Error(`no ${event} handler for ${tool}`);
  return found;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function vault(): string {
  const v = fullVault();
  cleanups.push(v.cleanup);
  // hooks.json and the wrapper come from the vault's own framework copy.
  mkdirSync(join(v.dir, ".lares/adapters"), { recursive: true });
  Bun.spawnSync(["cp", "-R", join(LARES_DIR, "adapters/codex"), join(v.dir, ".lares/adapters/codex")]);
  return v.dir;
}

/** Runs a hooks.json command the way Codex does: through a shell in the session cwd, payload on stdin. */
function runHook(cwd: string, h: Handler, payload: object, env: Record<string, string> = {}) {
  const result = Bun.spawnSync(["sh", "-c", h.command], {
    cwd,
    stdin: new TextEncoder().encode(JSON.stringify(payload)),
    env: { ...process.env, ...GIT_ENV, ...env },
  });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

const patch = (cwd: string, body: string) => ({
  cwd,
  hook_event_name: "PreToolUse",
  tool_name: "apply_patch",
  tool_input: { command: `*** Begin Patch\n${body}\n*** End Patch` },
});
const bash = (cwd: string, command: string) => ({
  cwd,
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command },
});
const denied = (r: { stdout: string }) => JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision === "deny";

/** A fake `bun` first on PATH, to simulate lares crashing or printing nothing. */
function fakeBun(script: string): string {
  const dir = mkdtempSync(join(tmpdir(), "lares-fakebun-"));
  writeFileSync(join(dir, "bun"), `#!/bin/sh\n${script}\n`);
  chmodSync(join(dir, "bun"), 0o755);
  return `${dir}:/usr/bin:/bin`;
}

describe("Codex hooks.json end to end", () => {
  test("denies a push, secrets, sources, framework code and unreadable patches; allows a clean patch", () => {
    const dir = vault();
    const pre = handler("PreToolUse", "apply_patch");
    expect(denied(runHook(dir, handler("PreToolUse", "Bash"), bash(dir, "git push")))).toBe(true);
    const iban = ["DE44", "5001", "0517", "5407", "3249", "31"].join("");
    expect(denied(runHook(dir, pre, patch(dir, `*** Add File: notes/a.md\n+IBAN ${iban}`)))).toBe(true);
    expect(denied(runHook(dir, pre, patch(dir, "*** Add File: sources/bank/a.csv\n+x")))).toBe(true);
    expect(denied(runHook(dir, pre, patch(dir, "*** Update File: .lares/app/cli/src/main.ts\n@@\n+x")))).toBe(true);
    expect(denied(runHook(dir, pre, bash(dir, "not a patch")))).toBe(true);

    const ok = runHook(dir, pre, patch(dir, "*** Add File: notes/a.md\n+# A"));
    expect(ok).toMatchObject({ code: 0 });
    expect(JSON.parse(ok.stdout)).toEqual({});
  }, 60_000);

  test("paths are relative to the session cwd, which may be a subfolder", () => {
    const dir = vault();
    mkdirSync(join(dir, "sources/bank"), { recursive: true });
    const r = runHook(
      join(dir, "sources"),
      handler("PreToolUse", "apply_patch"),
      patch(join(dir, "sources"), "*** Add File: bank/x.csv\n+x"),
    );
    expect(denied(r)).toBe(true);
  }, 30_000);

  test("post-write records the patch's files and Stop commits them, printing JSON", () => {
    const dir = vault();
    write(dir, "notes/a.md", "# A\n");
    runHook(dir, handler("PostToolUse", "apply_patch"), {
      ...patch(dir, "*** Add File: notes/a.md\n+# A"),
      hook_event_name: "PostToolUse",
      tool_response: "Success. Updated the following files:\nA notes/a.md\n",
    });
    const stop = runHook(dir, handler("Stop"), { cwd: dir, hook_event_name: "Stop", stop_hook_active: false });
    expect(stop.code).toBe(0);
    expect(JSON.parse(stop.stdout)).toEqual({});
    expect(git(dir, "log", "-1", "--format=%s").trim()).toBe("lares: update notes/a.md");
  }, 60_000);
});

describe("the wrapper fails closed", () => {
  const cases: [string, string][] = [
    ["Bun missing", ""],
    ["lares crashes", "exit 1"],
    ["lares prints nothing", "exit 0"],
    ["lares prints garbage", "echo oops"],
  ];
  for (const [name, script] of cases) {
    test(`${name}: pre-* hooks block with exit 2 and a reason; Stop reports without looping`, () => {
      const dir = vault();
      const PATH = script === "" ? "/usr/bin:/bin" : fakeBun(script);
      const pre = runHook(dir, handler("PreToolUse", "Bash"), bash(dir, "ls"), { PATH });
      expect(pre.code).toBe(2);
      expect(pre.stderr).toContain("fail closed");
      const stop = runHook(dir, handler("Stop"), { cwd: dir, hook_event_name: "Stop" }, { PATH });
      expect(stop.code).toBe(0);
      expect(Object.keys(JSON.parse(stop.stdout))).toEqual(["systemMessage"]);
    }, 30_000);
  }

  test("outside a Git repository the hook blocks instead of passing", () => {
    const outside = mkdtempSync(join(tmpdir(), "lares-outside-"));
    const r = runHook(outside, handler("PreToolUse", "Bash"), bash(outside, "git push"));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("fail closed");
  });

  test("timeouts are explicit and generous", () => {
    for (const [event, groups] of Object.entries(HOOKS.hooks))
      for (const g of groups) for (const h of g.hooks) expect(h.timeout, event).toBeGreaterThanOrEqual(30);
  });
});
