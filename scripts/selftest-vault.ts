/**
 * A throwaway Git copy of the demo vault for the self-tests (LARES-043), so the Changes view has history:
 * a first commit by the user and an agent turn that changes an area page and a `sources/` file (which the
 * default allow-list hides). Fixed author and dates; no system or global Git config. Returns the folder and
 * a cleanup function.
 */
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DEMO = realpathSync(fileURLToPath(new URL("../demo-vault", import.meta.url)));

export function selfTestVault(): { dir: string; cleanup: () => void } {
  const dir = join(realpathSync(mkdtempSync(join(tmpdir(), "lares-selftest-vault-"))), "vault");
  const cleanup = () => rmSync(join(dir, ".."), { recursive: true, force: true });
  try {
    cpSync(DEMO, dir, { recursive: true });
    const git = (date: string, ...args: string[]) => {
      const result = Bun.spawnSync(["git", ...args], {
        cwd: dir,
        env: {
          PATH: process.env["PATH"] ?? "",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_AUTHOR_NAME: "Robin Vale",
          GIT_AUTHOR_EMAIL: "robin@example.invalid",
          GIT_COMMITTER_NAME: "Robin Vale",
          GIT_COMMITTER_EMAIL: "robin@example.invalid",
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        },
      });
      if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    };
    git("2026-12-01T09:00:00+00:00", "init", "-q", "-b", "main");
    git("2026-12-01T09:00:00+00:00", "add", "-A");
    git("2026-12-01T09:00:00+00:00", "commit", "-q", "-m", "Set up the demo vault");
    appendFileSync(join(dir, "areas/home/status.md"), "\nThe boiler service is booked.\n");
    mkdirSync(join(dir, "sources/demo-bank"), { recursive: true });
    writeFileSync(join(dir, "sources/demo-bank/statement.csv"), "date,amount\n2026-12-01,-42.00\n");
    git("2026-12-02T18:30:00+00:00", "add", "-A");
    git(
      "2026-12-02T18:30:00+00:00",
      "commit",
      "-q",
      "-m",
      "lares: update 2 files (areas/home, sources)",
      "-m",
      "Lares-Agent: claude-code",
    );
    return { dir, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
