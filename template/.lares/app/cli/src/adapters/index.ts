/** Agent adapters: `lares hook <event> --agent <name>` (ADR 0009). Each adapter only reshapes payloads. */
import type { CommandResult } from "../doctor.ts";
import { type HookDecision, type HookInput, hook } from "../hook.ts";
import { fromClaudeCode, toClaudeCode } from "./claude-code.ts";
import { fromCodex, toCodex } from "./codex.ts";

interface Adapter {
  /** A `deny` result is a decision the adapter must make itself (an unreadable payload: fail closed). */
  readonly from: (event: string, payload: Record<string, unknown>) => HookInput | { readonly deny: string };
  readonly to: (event: string, decision: HookDecision | null, code: number, out: string) => CommandResult;
}

export const ADAPTERS: Readonly<Record<string, Adapter>> = {
  "claude-code": { from: fromClaudeCode, to: toClaudeCode },
  codex: { from: fromCodex, to: toCodex },
};

export async function agentHook(agent: string, event: string, stdin: string, vault: string): Promise<CommandResult> {
  const adapter = ADAPTERS[agent];
  if (adapter === undefined)
    return { code: 2, out: `Unknown agent: ${agent}. Known: ${Object.keys(ADAPTERS).join(", ")}` };
  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(stdin) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    payload = parsed as Record<string, unknown>;
  } catch {
    return adapter.to(event, null, 2, "the agent's hook payload is not a JSON object");
  }
  const input = adapter.from(event, payload);
  if ("deny" in input) return adapter.to(event, { decision: "deny", reason: input.deny }, 0, "");
  const result = await hook(event, JSON.stringify(input), { vault });
  if (result.code !== 0) return adapter.to(event, null, result.code, result.out);
  return adapter.to(event, JSON.parse(result.out) as HookDecision, 0, "");
}
