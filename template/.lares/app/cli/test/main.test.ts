import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, run, wrongVault } from "../src/main.ts";
import { failureReason } from "../src/process.ts";

test("--version prints the core version", async () => {
  expect(await run(["--version"])).toEqual({ code: 0, out: "0.3.0" });
});

test("unknown commands and bad arguments exit with code 2", async () => {
  const unknown = await run(["frobnicate"]);
  expect(unknown.code).toBe(2);
  expect(unknown.out).toContain("Unknown command: frobnicate");
  expect((await run(["doctor", "--vault"])).code).toBe(2);
  expect((await run(["doctor", "extra"])).code).toBe(2);
});

test("parseArgs reads --vault in both forms and defaults to cwd", () => {
  expect(parseArgs(["doctor"], "/v")).toEqual({ command: "doctor", vault: "/v", json: false });
  expect(parseArgs(["doctor", "--vault", "x", "--json"], "/v")).toEqual({ command: "doctor", vault: "x", json: true });
  expect(parseArgs(["doctor", "--vault=y"], "/v")).toMatchObject({ vault: "y" });
});

test("doctor on a folder that is not a vault exits with code 2", async () => {
  const result = await run(["doctor", "--vault", "/definitely/not/a/vault"]);
  expect(result.code).toBe(2);
  expect(result.out).toContain("Not a Lares vault");
});

test("parseArgs reads --only and rejects unknown parts", () => {
  expect(parseArgs(["doctor", "--only", "safety"], "/v")).toMatchObject({ only: "safety" });
  expect(parseArgs(["doctor", "--only=contract"], "/v")).toMatchObject({ only: "contract" });
  expect(parseArgs(["doctor", "--only", "all"], "/v").error).toBe("--only needs contract, safety or backup");
});

test("a vault's shim refuses to act on its own vault from inside another vault, unless --vault is given", async () => {
  const root = mkdtempSync(join(tmpdir(), "lares-two-vaults-"));
  try {
    for (const name of ["brain", "work-notes"]) {
      mkdirSync(join(root, name, ".lares"), { recursive: true });
      mkdirSync(join(root, name, "about"));
      writeFileSync(join(root, name, ".lares/manifest.yaml"), "lares: 0.0.0\n");
    }
    const env = { LARES_VAULT: join(root, "brain") };
    expect(wrongVault(["doctor"], join(root, "brain", "about"), env)).toBeNull();
    expect(wrongVault(["doctor"], root, env)).toBeNull(); // outside any vault: hooks and schedules
    expect(wrongVault(["doctor", "--vault", join(root, "work-notes")], join(root, "work-notes"), env)).toBeNull();
    expect(wrongVault(["doctor"], join(root, "work-notes"), {})).toBeNull();
    const refused = await run(["doctor"], join(root, "work-notes", "about"), async () => "", env);
    expect(refused.code).toBe(2);
    expect(refused.out).toContain(`the current folder is in the vault ${join(root, "work-notes")}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("failureReason tells a missing program, a timeout and a non-zero exit apart", () => {
  const which = (bin: string) => (bin === "bun" ? "/opt/bun/bin/bun" : null);
  expect(failureReason(["nope", "x"], null, 1000, which)).toBe("nope was not found on PATH. Install it, then retry.");
  expect(failureReason(["bun", "install"], null, 15 * 60_000, which)).toContain(
    "bun install did not finish within 15 min (timed out or was stopped)",
  );
  expect(failureReason(["bun", "install"], { code: 1, stdout: "", stderr: "lockfile mismatch\n" }, 1000, which)).toBe(
    "bun install exited with code 1:\nlockfile mismatch",
  );
});
