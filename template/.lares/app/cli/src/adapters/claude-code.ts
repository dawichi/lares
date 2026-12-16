/**
 * Claude Code adapter (LARES-020, ADR 0009): reshapes Claude Code hook payloads into the normalized
 * `lares hook` events and the normalized decisions back into Claude Code's hook output. No policy here.
 *
 * Verified against https://code.claude.com/docs/en/hooks on 2026-12-07 (see the capability table in
 * docs/architecture/core-cli-hooks.md). Key facts this mapping relies on:
 * - PreToolUse denies with `hookSpecificOutput.permissionDecision: "deny"`; "allow" is never returned,
 *   because it would skip the user's own permission prompts.
 * - Any exit code other than 0 or 2 is non-blocking; settings.json sets `onFailure: "block"` on the
 *   PreToolUse handlers so a crashed or missing `lares` blocks instead (Claude Code >= 2.1.295).
 * - Stop continues the turn with top-level `decision: "block"` and `reason`; `stop_hook_active` is true
 *   while continuing because of a stop hook.
 */
import type { HookDecision, HookInput } from "../hook.ts";

/** The `lares hook` event each adapter event maps to. */
export const CLAUDE_CODE_EVENTS = ["pre-write", "pre-bash", "post-write", "turn-end", "session-start"] as const;

type Payload = Record<string, unknown>;

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** The agent's session id, which keys the per-session commit tracking (docs: "Hook protocol"). */
function sessionOf(payload: Payload): { readonly session?: string } {
  const id = str(payload["session_id"]);
  return id !== undefined && id.trim() !== "" ? { session: id } : {};
}

function toolInput(payload: Payload): Payload {
  const input = payload["tool_input"];
  return typeof input === "object" && input !== null ? (input as Payload) : {};
}

/** The file a file tool targets and the text it adds (Write: content; Edit: new_string; legacy MultiEdit: every new_string). */
function fileWrite(payload: Payload): { path: string; content: string } | null {
  const input = toolInput(payload);
  const path = str(input["file_path"]) ?? str(input["notebook_path"]);
  if (path === undefined) return null;
  const edits = Array.isArray(input["edits"])
    ? (input["edits"] as unknown[]).map((e) =>
        typeof e === "object" && e !== null ? (str((e as Payload)["new_string"]) ?? "") : "",
      )
    : [];
  const content = str(input["content"]) ?? str(input["new_string"]) ?? str(input["new_source"]) ?? edits.join("\n");
  return { path, content };
}

/** Claude Code payload → normalized event, or a denial when a file write's target can't be read. */
export function fromClaudeCode(event: string, payload: Payload): HookInput | { readonly deny: string } {
  switch (event) {
    case "pre-write": {
      const write = fileWrite(payload);
      // Fail closed: a file tool whose target path can't be read is not let through unchecked.
      if (write === null) return { deny: "Lares could not read the target path of this file write, so it is blocked." };
      return { agent: "claude-code", ...sessionOf(payload), writes: [write] };
    }
    case "pre-bash": {
      const command = str(toolInput(payload)["command"]) ?? "";
      const cwd = str(payload["cwd"]);
      return { agent: "claude-code", ...sessionOf(payload), command, ...(cwd !== undefined ? { cwd } : {}) };
    }
    case "post-write": {
      const write = fileWrite(payload);
      return { agent: "claude-code", ...sessionOf(payload), paths: write === null ? [] : [write.path] };
    }
    case "turn-end":
      return { agent: "claude-code", ...sessionOf(payload), continued: payload["stop_hook_active"] === true };
    default:
      return { agent: "claude-code", ...sessionOf(payload) };
  }
}

export interface AdapterOutput {
  readonly code: number;
  /** JSON for stdout, or "" for no output. */
  readonly out: string;
}

const json = (value: object): AdapterOutput => ({ code: 0, out: JSON.stringify(value) });

/**
 * Normalized decision → Claude Code output. `laresCode` 2 means lares rejected the event (malformed input,
 * not a vault): a pre-* hook then blocks with exit 2; other events tell the user without blocking.
 */
export function toClaudeCode(
  event: string,
  decision: HookDecision | null,
  laresCode: number,
  laresOut: string,
): AdapterOutput {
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
      return decision.reason !== undefined ? json({ systemMessage: decision.reason }) : { code: 0, out: "" };
    case "allow":
      if (event === "post-write" && decision.feedback !== undefined)
        return json({ decision: "block", reason: decision.feedback });
      if (event === "session-start" && decision.context !== undefined)
        return json({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: decision.context } });
      return { code: 0, out: "" };
  }
}
