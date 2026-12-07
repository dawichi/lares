import { expect, test } from "bun:test";
import { parseArgs, run } from "../src/main.ts";

test("--version prints the core version", async () => {
  expect(await run(["--version"])).toEqual({ code: 0, out: "0.0.0" });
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
