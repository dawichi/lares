import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fullVault, GIT_ENV, git, LARES_DIR, write } from "./git-vault.ts";

interface Handler {
  type: string;
  command: string;
  timeout: number;
  onFailure?: string;
}
type Settings = { hooks: Record<string, { matcher?: string; hooks: Handler[] }[]> };

const SETTINGS = (await Bun.file(join(LARES_DIR, "adapters/claude-code/settings.json")).json()) as Settings;

function handler(event: string, tool?: string): Handler {
  const group = SETTINGS.hooks[event]?.find((g) => tool === undefined || g.matcher?.split("|").includes(tool));
  const found = group?.hooks[0];
  if (found === undefined) throw new Error(`no ${event} handler for ${tool}`);
  return found;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Runs a settings.json command the way Claude Code does: through a shell, payload on stdin. */
function runHook(dir: string, h: Handler, payload: object, env: Record<string, string> = {}) {
  const result = Bun.spawnSync(["sh", "-c", h.command], {
    cwd: dir,
    stdin: new TextEncoder().encode(JSON.stringify(payload)),
    env: { ...process.env, ...GIT_ENV, CLAUDE_PROJECT_DIR: dir, ...env },
  });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

const pre = (dir: string, tool: string, input: object) => ({
  session_id: "s",
  cwd: dir,
  hook_event_name: "PreToolUse",
  tool_name: tool,
  tool_input: input,
});

describe("Claude Code settings.json", () => {
  test("maps the documented hooks and blocks PreToolUse on failure", () => {
    expect(Object.keys(SETTINGS.hooks).sort()).toEqual(["PostToolUse", "PreToolUse", "SessionStart", "Stop"]);
    for (const tool of ["Write", "Edit", "MultiEdit", "NotebookEdit", "Bash", "PowerShell"])
      expect(handler("PreToolUse", tool).onFailure).toBe("block");
    expect(handler("Stop").onFailure).toBeUndefined();
  });

  test("end to end: denies a push and a secret, lets ordinary writes through silently, commits at Stop", () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    const dir = v.dir;

    const push = runHook(dir, handler("PreToolUse", "Bash"), pre(dir, "Bash", { command: "git push" }));
    expect(push.code).toBe(0);
    expect(JSON.parse(push.stdout).hookSpecificOutput.permissionDecision).toBe("deny");

    const iban = ["DE44", "5001", "0517", "5407", "3249", "31"].join("");
    const secret = runHook(
      dir,
      handler("PreToolUse", "Write"),
      pre(dir, "Write", { file_path: join(dir, "notes/a.md"), content: `IBAN ${iban}` }),
    );
    expect(JSON.parse(secret.stdout).hookSpecificOutput.permissionDecisionReason).toContain("secret.iban");

    const ok = runHook(
      dir,
      handler("PreToolUse", "Write"),
      pre(dir, "Write", { file_path: join(dir, "notes/a.md"), content: "# A\n" }),
    );
    expect(ok).toMatchObject({ code: 0, stdout: "" });

    write(dir, "notes/a.md", "# A\n");
    const post = runHook(dir, handler("PostToolUse", "Write"), {
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { file_path: join(dir, "notes/a.md"), content: "# A\n" },
      tool_response: { filePath: join(dir, "notes/a.md"), type: "create" },
    });
    expect(post).toMatchObject({ code: 0, stdout: "" });

    const stop = runHook(dir, handler("Stop"), { hook_event_name: "Stop", stop_hook_active: false });
    expect(stop.code).toBe(0);
    expect(git(dir, "log", "-1", "--format=%s").trim()).toBe("lares: update notes/a.md");

    const start = runHook(dir, handler("SessionStart"), { hook_event_name: "SessionStart", source: "startup" });
    expect(JSON.parse(start.stdout).hookSpecificOutput.additionalContext).toStartWith('Lares vault "test"');
  }, 60_000);

  test("without Bun the shim exits 2, which Claude Code treats as a block (onFailure covers any other failure)", () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    const result = runHook(v.dir, handler("PreToolUse", "Bash"), pre(v.dir, "Bash", { command: "ls" }), {
      PATH: "/usr/bin:/bin",
    });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Bun is not on PATH");
  });

  test("a malformed payload blocks a PreToolUse with exit 2", () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    const result = Bun.spawnSync(["sh", "-c", handler("PreToolUse", "Bash").command], {
      cwd: v.dir,
      stdin: new TextEncoder().encode("not json"),
      env: { ...process.env, ...GIT_ENV, CLAUDE_PROJECT_DIR: v.dir },
    });
    expect(result.exitCode).toBe(2);
    expect(result.stderr.toString()).toContain("lares hook pre-bash failed");
  });
});
