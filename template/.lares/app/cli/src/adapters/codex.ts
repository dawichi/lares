/**
 * Codex adapter (LARES-021, ADR 0009): reshapes Codex hook payloads into normalized `lares hook` events and
 * normalized decisions back into Codex hook output. No policy here.
 *
 * Verified 2026-12-07 against the Codex hooks docs and a live recording with codex-cli 0.172.0
 * (fixtures/adapters/codex.json). Facts this mapping relies on:
 * - `apply_patch` sends the raw patch envelope in `tool_input.command`; paths are relative to `cwd`.
 * - `Bash` sends `tool_input.command` as a string.
 * - PreToolUse denies with `hookSpecificOutput.permissionDecision: "deny"`; "allow" is never returned.
 * - Stop continues with top-level `decision: "block"` and `reason`; it expects JSON on stdout.
 * - Codex fails open on hook errors, so `.lares/adapters/codex/hook.sh` turns failures into exit 2.
 */
import { isAbsolute, resolve } from "node:path";
import type { HookDecision, HookInput } from "../hook.ts";

type Payload = Record<string, unknown>;

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** The agent's session id, which keys the per-session commit tracking (docs: "Hook protocol"). */
function sessionOf(payload: Payload): { readonly session?: string } {
  const id = str(payload["session_id"]);
  return id !== undefined && id.trim() !== "" ? { session: id } : {};
}

function command(payload: Payload): string | undefined {
  const input = payload["tool_input"];
  if (typeof input !== "object" || input === null) return undefined;
  const value = (input as Payload)["command"];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string").join(" ");
  return str(value);
}

export interface PatchFile {
  readonly path: string;
  /** The `+` lines this file gains (Add File and Update File hunks). */
  readonly added: string;
}

const HEADER = /^\*\*\* (Add File|Update File|Delete File|Move to): (.*)$/;

/**
 * Reads the file paths and added lines of an apply_patch envelope (grammar: codex-rs/apply-patch/src/parser.rs).
 * Returns null when the text isn't a patch Lares can inspect: callers must then deny (fail closed), so a
 * future format change blocks writes instead of letting them through unchecked.
 */
export function parseApplyPatch(text: string): PatchFile[] | null {
  let lines = text.replace(/\r\n/g, "\n").split("\n");
  // Lenient form: the envelope inside a heredoc (`apply_patch <<'EOF' … EOF`).
  const begin = lines.findIndex((l) => l.trim() === "*** Begin Patch");
  const end = lines.findIndex((l) => l.trim() === "*** End Patch");
  if (begin === -1 || end === -1 || end < begin) return null;
  if (lines.slice(0, begin).some((l) => l.trim() !== "" && !/<<\s*['"]?\w+['"]?\s*$/.test(l))) return null;
  lines = lines.slice(begin + 1, end);

  const files: { path: string; added: string[] }[] = [];
  let current: { path: string; added: string[] } | null = null;
  let headers = 0;
  for (const line of lines) {
    const header = HEADER.exec(line);
    if (header !== null) {
      const path = (header[2] ?? "").trim();
      if (path === "") return null;
      headers++;
      current = { path, added: [] };
      files.push(current);
      if (header[1] === "Delete File") current = null; // no added lines, but the path is still checked
      continue;
    }
    if (line.startsWith("*** Environment ID: ") || line.startsWith("*** End of File") || line.startsWith("@@"))
      continue;
    if (line.startsWith("*** ")) return null; // an unknown directive: the format changed
    if (current !== null && line.startsWith("+")) current.added.push(line.slice(1));
  }
  if (headers === 0) return null;
  return files.map((f) => ({ path: f.path, added: f.added.join("\n") }));
}

function absolute(payload: Payload, path: string): string {
  const cwd = str(payload["cwd"]);
  return isAbsolute(path) || cwd === undefined ? path : resolve(cwd, path);
}

export const UNREADABLE_PATCH =
  "Lares could not read the file paths of this apply_patch call, so it is blocked (fail closed). Retry the edit as a standard patch.";

export function fromCodex(event: string, payload: Payload): HookInput | { readonly deny: string } {
  const toolName = str(payload["tool_name"]);
  switch (event) {
    case "pre-write": {
      const files = toolName === "apply_patch" ? parseApplyPatch(command(payload) ?? "") : null;
      if (files === null) return { deny: UNREADABLE_PATCH };
      return {
        agent: "codex",
        ...sessionOf(payload),
        writes: files.map((f) => ({ path: absolute(payload, f.path), content: f.added })),
      };
    }
    case "pre-bash": {
      const cwd = str(payload["cwd"]);
      return {
        agent: "codex",
        ...sessionOf(payload),
        command: command(payload) ?? "",
        ...(cwd !== undefined ? { cwd } : {}),
      };
    }
    case "post-write": {
      const files = toolName === "apply_patch" ? parseApplyPatch(command(payload) ?? "") : null;
      return { agent: "codex", ...sessionOf(payload), paths: (files ?? []).map((f) => absolute(payload, f.path)) };
    }
    case "turn-end":
      return { agent: "codex", ...sessionOf(payload), continued: payload["stop_hook_active"] === true };
    default:
      return { agent: "codex", ...sessionOf(payload) };
  }
}

const json = (value: object) => ({ code: 0, out: JSON.stringify(value) });

/**
 * Normalized decision → Codex output. Always prints a JSON object (the wrapper treats empty output as a
 * failure). A lares failure denies a pre-* hook with exit 2; on other events it is reported, never looped.
 */
export function toCodex(event: string, decision: HookDecision | null, laresCode: number, laresOut: string) {
  if (decision === null || laresCode !== 0) {
    const reason = `lares hook ${event} failed: ${laresOut}`;
    if (event === "pre-write" || event === "pre-bash") return { code: 2, out: reason };
    return json({ systemMessage: reason });
  }
  switch (decision.decision) {
    case "deny":
      return json({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: decision.reason,
        },
      });
    case "continue":
      return json({ decision: "block", reason: decision.reason });
    case "done":
      return json(decision.reason !== undefined ? { systemMessage: decision.reason } : {});
    case "allow":
      if (event === "post-write" && decision.feedback !== undefined)
        return json({ decision: "block", reason: decision.feedback });
      if (event === "session-start" && decision.context !== undefined)
        return json({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: decision.context } });
      return json({});
  }
}
