import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HARNESS = fileURLToPath(new URL("./selftest-web.ts", import.meta.url));

/** Runs the harness with `bin` as the dashboard, its temporary folders in a folder of its own. */
async function harness(bin: (dir: string) => string) {
  const dir = mkdtempSync(join(tmpdir(), "lares-websafe-test-"));
  try {
    const temp = join(dir, "tmp");
    mkdirSync(temp);
    writeFileSync(join(dir, "index.html"), "<!doctype html>");
    const run = Bun.spawn([process.execPath, HARNESS], {
      env: { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp, LARES_DASHBOARD_BIN: bin(dir), LARES_UI_DIST: dir },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, error, code] = await Promise.all([
      new Response(run.stdout).text(),
      new Response(run.stderr).text(),
      run.exited,
    ]);
    // Bun may keep a cache of its own in the temporary folder; only the harness's folders matter.
    const left = readdirSync(temp).filter((name) => name.startsWith("lares-"));
    return { out, error, code, left };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Git stands in for a dashboard that fails at startup: it rejects `--web-self-test` and exits at once.
test("the web self-test reports a dashboard that exits before its report", async () => {
  const run = await harness(() => Bun.which("git") ?? "git");
  expect(run.error).toMatch(/the dashboard exited \(code [1-9]\d*\) before reporting/);
  expect(run.code).toBe(1);
  expect(run.left).toEqual([]);
}, 30_000);

test("the web self-test cleans up when the dashboard cannot start", async () => {
  const run = await harness((dir) => join(dir, "missing"));
  expect(run.error).toContain("Web-mode self-test failed:");
  expect(run.code).toBe(1);
  expect(run.left).toEqual([]);
}, 30_000);

// The stand-in is a script with a shebang line, which Windows can't start.
test.skipIf(process.platform === "win32")(
  "the web self-test keeps a report from a dashboard that exits right after sending it",
  async () => {
    const run = await harness((dir) => {
      const bin = join(dir, "dashboard");
      writeFileSync(
        bin,
        `#!${process.execPath}
const url = new URL(process.argv[3]);
await fetch(new URL("/api/self-test-report", url), {
  method: "PUT",
  headers: { "content-type": "application/json", "x-lares-token": url.hash.slice("#token=".length) },
  body: JSON.stringify([{ name: "stand-in", ok: true, detail: "reported" }]),
});
`,
      );
      chmodSync(bin, 0o755);
      return bin;
    });
    expect(run.out).toContain("Web-mode self-test: 1/1 passed.");
    expect(run.code).toBe(0);
    expect(run.left).toEqual([]);
  },
  30_000,
);
