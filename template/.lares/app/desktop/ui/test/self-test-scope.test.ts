import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ANY_VAULT_VIEWS, ANY_VAULT_WORST_CASE_MS, SETTLE_LIMIT_MS, selfTestScope } from "../src/self-test-scope.ts";

const DESKTOP = join(import.meta.dir, "../..");

test("only the demo vault gets the walkthrough that asserts its content; any other vault gets the generic checks", () => {
  const demo = "lares: 0.0.0\nbun: 1.4.4\nvault:\n  name: demo-vault\n  timezone: Europe/Lisbon\nmodules: []\n";
  const fresh = "lares: 0.1.0\nbun: 1.4.4\nvault:\n  name: brain\n  timezone: UTC\n  use: personal\nmodules: []\n";
  expect(selfTestScope(demo)).toBe("demo");
  expect(selfTestScope(fresh)).toBe("any");
  expect(selfTestScope("name: demo-vault\n")).toBe("any");
  expect(selfTestScope("vault: [unclosed")).toBe("any");
  expect(selfTestScope(null)).toBe("any");
});

test("the any-vault walkthrough finishes well inside the app's self-test timeout, even if every page is slow", () => {
  const rust = readFileSync(join(DESKTOP, "src-tauri/src/main.rs"), "utf8");
  const seconds = Number(/SELF_TEST_TIMEOUT: Duration = Duration::from_secs\((\d+)\)/.exec(rust)?.[1]);
  expect(seconds).toBeGreaterThan(0);
  expect(ANY_VAULT_WORST_CASE_MS).toBe((ANY_VAULT_VIEWS.length + 1) * SETTLE_LIMIT_MS + 10_000);
  // runSelfTest() before it takes a few seconds (the CSP network probe waits up to 2 s): keep a wide margin.
  expect(ANY_VAULT_WORST_CASE_MS).toBeLessThan(seconds * 1000 - 30_000);
  // settled() in self-test.ts polls 100 times every 50 ms: the limit used above.
  const selfTest = readFileSync(join(DESKTOP, "ui/src/self-test.ts"), "utf8");
  expect(selfTest).toMatch(
    /async function settled[\s\S]*?for \(let i = 0; i < 100; i\+\+\)[\s\S]*?setTimeout\(r, 50\)/,
  );
});

test("the any-vault pages need nothing a fresh vault lacks: no module, area, view or note of the demo", () => {
  for (const [route] of ANY_VAULT_VIEWS) {
    expect(route).not.toMatch(/media-log|finance|budget|career|car\b|notes\/|views\//);
  }
  expect(new Set(ANY_VAULT_VIEWS.map(([route]) => route)).size).toBe(ANY_VAULT_VIEWS.length);
});
