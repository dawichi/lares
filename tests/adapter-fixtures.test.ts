import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fromClaudeCode, toClaudeCode } from "../template/.lares/app/cli/src/adapters/claude-code.ts";
import { fromCodex, toCodex } from "../template/.lares/app/cli/src/adapters/codex.ts";
import type { HookDecision } from "../template/.lares/app/cli/src/hook.ts";
import { FIXTURES } from "./helpers.ts";

interface Fixture {
  toEvent: { name: string; event: string; payload: Record<string, unknown>; expect: unknown }[];
  toOutput: {
    name: string;
    event: string;
    decision: HookDecision | null;
    laresCode?: number;
    expect: { code: number; json?: unknown; jsonKeys?: string[] };
  }[];
}

const adapters = {
  "claude-code": { from: fromClaudeCode, to: toClaudeCode },
  codex: { from: fromCodex, to: toCodex },
} as const;

for (const [agent, adapter] of Object.entries(adapters)) {
  const fixture = (await Bun.file(join(FIXTURES, "adapters", `${agent}.json`)).json()) as Fixture;
  describe(`fixtures/adapters/${agent}.json: payload → event`, () => {
    for (const c of fixture.toEvent) {
      test(c.name, () => {
        const result = adapter.from(c.event, c.payload);
        // `{ "deny": true }`: the adapter must refuse the payload itself (fail closed).
        if ((c.expect as { deny?: unknown }).deny === true) expect("deny" in result).toBe(true);
        else expect(result).toEqual(c.expect as never);
      });
    }
  });
  describe(`fixtures/adapters/${agent}.json: decision → output`, () => {
    for (const c of fixture.toOutput) {
      test(c.name, () => {
        const out = adapter.to(c.event, c.decision, c.laresCode ?? 0, "boom");
        expect(out.code).toBe(c.expect.code);
        if (c.expect.jsonKeys !== undefined) expect(Object.keys(JSON.parse(out.out))).toEqual(c.expect.jsonKeys);
        else if (c.expect.json === null) {
          if (out.code === 0) expect(out.out).toBe("");
        } else expect(JSON.parse(out.out)).toEqual(c.expect.json);
      });
    }
  });
}
