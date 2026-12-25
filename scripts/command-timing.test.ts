import { expect, test } from "bun:test";
import { commandLabel, commandTimer } from "./command-timing.ts";

/** A timer on a clock that moves by the given steps, one per reading. */
function timer(...steps: number[]) {
  const lines: string[] = [];
  let time = 0;
  const now = () => {
    time += steps.shift() ?? 0;
    return time;
  };
  return { lines, timed: commandTimer((line) => lines.push(line), now) };
}

test("a label is the program, its script and its subcommands", () => {
  expect(commandLabel(["git", "commit", "-q", "-m", "a message"])).toBe("git commit");
  expect(commandLabel(["bun", "/tmp/x/cli/src/main.ts", "setup", "--vault", "/tmp/x/brain"])).toBe("bun main.ts setup");
  expect(commandLabel(["bun", "/tmp/x/e2e-driver.ts", "upgrade", "plan", "--tag", "v1"])).toBe(
    "bun e2e-driver.ts upgrade plan",
  );
  expect(commandLabel(["/tmp/x/bin/lares", "doctor", "--json"])).toBe("lares doctor");
  expect(commandLabel(["/opt/restic", "-r", "/tmp/x/repo", "restore", "0a1b2c", "--target", "/tmp/y"])).toBe(
    "restic restore",
  );
});

test("a label leaves out options, their values, paths, addresses and digests", () => {
  const digest = "a1b2".repeat(16);
  const labels = [
    commandLabel(["lares", "ui", "apply", "--approve", `ordinary:${digest}`]),
    commandLabel(["git", "push", "https://robin:secret@example.invalid/x.git", "main"]),
    commandLabel(["restic", "-r", "rest:https://robin:secret@example.invalid", "init"]),
    commandLabel(["sh", "-c", "PASSWORD=secret run"]),
  ];
  expect(labels).toEqual(["lares ui apply", "git push", "restic init", "sh"]);
});

test("each command prints its duration and exit code as it finishes", async () => {
  const { lines, timed } = timer(0, 1500, 0, 250);
  expect(
    timed.sync(
      ["git", "status"],
      () => ({ code: 0, out: "private output" }),
      (r) => r.code,
    ).code,
  ).toBe(0);
  expect(
    await timed.async(
      ["restic", "version"],
      async () => null,
      () => null,
    ),
  ).toBeNull();
  expect(lines).toEqual(["[1.5 s] git status (exit 0)", "[0.3 s] restic version (did not finish)"]);
});

test("a failing command and one that throws are printed too, and the error is passed on", async () => {
  const { lines, timed } = timer(0, 2000, 0, 100, 0, 100);
  timed.sync(
    ["bun", "install"],
    () => 1,
    (code) => code,
  );
  const missing = () => {
    throw new Error("not found");
  };
  expect(() => timed.sync(["absent"], missing, () => 0)).toThrow("not found");
  await expect(
    timed.async(
      ["absent"],
      async () => missing(),
      () => 0,
    ),
  ).rejects.toThrow("not found");
  expect(lines).toEqual([
    "[2.0 s] bun install (exit 1)",
    "[0.1 s] absent (did not start)",
    "[0.1 s] absent (did not start)",
  ]);
});

test("the summary lists the slowest commands first, with the total", () => {
  const { timed } = timer(0, 1000, 0, 3000, 0, 2000);
  for (const name of ["one", "two", "three"])
    timed.sync(
      [name],
      () => 0,
      (code) => code,
    );
  expect(timed.summary(2)).toBe("Slowest of 3 commands (6.0 s in all):\n  3.0 s  two\n  2.0 s  three");
});
