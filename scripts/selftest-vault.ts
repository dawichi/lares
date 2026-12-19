/**
 * A throwaway Git copy of the demo vault for the self-tests (LARES-043), so the Changes view has history:
 * a first commit by the user and an agent turn that changes an area page and a `sources/` file (which the
 * default allow-list hides). Fixed author and dates; no system or global Git config. Returns the folder and
 * a cleanup function.
 */
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fillTemplate, isInstalledOrBuilt, useTemplateVars } from "../template/.lares/app/core/src/index.ts";

/**
 * Replaces `from` by `to` exactly once in a file of the temporary copy, and fails loudly when the demo vault no
 * longer holds `from`, so the fixture below can never silently stop applying.
 */
function edit(dir: string, file: string, from: string, to: string): void {
  const path = join(dir, file);
  const text = readFileSync(path, "utf8");
  if (text.split(from).length !== 2) throw new Error(`${file}: expected exactly one "${from.trim()}"`);
  writeFileSync(
    path,
    text.replace(from, () => to),
  );
}

/**
 * The v0.4.7 personalization the self-test checks on the temporary copy only (never the demo vault or a fresh
 * one): areas listed Career then Car (the demo's default order is alphabetical), Career with an icon and a colour,
 * Car without either, and the Car Costs tab listing the month chart first (its default order is by file name, so
 * "by kind" would come first).
 */
function personalize(dir: string): void {
  appendFileSync(join(dir, ".lares/manifest.yaml"), "dashboard:\n  area_order: [career, car]\n");
  const careerTabs = "tabs: [Overview, Pipeline, Timeline, Companies]\n";
  edit(dir, "areas/career/status.md", careerTabs, `${careerTabs}icon: briefcase\ncolor: blue\n`);
  const carTabs = "tabs: [Overview, Costs, Table]\n";
  edit(dir, "areas/car/status.md", carTabs, `${carTabs}view_order:\n  Costs: [car-costs-by-month]\n`);
}

const DEMO = realpathSync(fileURLToPath(new URL("../demo-vault", import.meta.url)));
const REPO = realpathSync(fileURLToPath(new URL("..", import.meta.url)));

export function selfTestVault({ personalized = true }: { personalized?: boolean } = {}): {
  dir: string;
  cleanup: () => void;
} {
  const dir = join(realpathSync(mkdtempSync(join(tmpdir(), "lares-selftest-vault-"))), "vault");
  const cleanup = () => rmSync(join(dir, ".."), { recursive: true, force: true });
  try {
    cpSync(DEMO, dir, { recursive: true });
    if (personalized) personalize(dir);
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

/**
 * A vault as a fresh /setup leaves it (LARES-067): the template's framework and starting files, no modules,
 * no data, one commit. Built from the tracked template files without installing anything, because the
 * dashboard only reads the vault. Returns the folder and a cleanup function.
 */
export function freshTestVault(): { dir: string; cleanup: () => void } {
  const dir = join(realpathSync(mkdtempSync(join(tmpdir(), "lares-selftest-fresh-"))), "vault");
  const cleanup = () => rmSync(join(dir, ".."), { recursive: true, force: true });
  try {
    const listed = Bun.spawnSync(["git", "ls-files", "-z", "--", "template/.lares", "template/vault"], { cwd: REPO });
    const vars = {
      "vault-name": "fresh",
      "install-date": "2026-12-01",
      areas: "| (none yet) | |",
      ...useTemplateVars("personal", "en"),
    };
    for (const file of listed.stdout.toString().split("\0").filter(Boolean)) {
      const vaultPath = file.startsWith("template/vault/")
        ? file.slice("template/vault/".length)
        : file.slice("template/".length);
      if (vaultPath.startsWith(".lares/") && isInstalledOrBuilt(vaultPath)) continue;
      const target = join(dir, vaultPath);
      mkdirSync(dirname(target), { recursive: true });
      const text = readFileSync(join(REPO, file));
      writeFileSync(target, file.startsWith("template/vault/") ? fillTemplate(text.toString("utf8"), vars) : text);
    }
    writeFileSync(
      join(dir, ".lares/manifest.yaml"),
      "lares: 0.0.0\nbun: 1.4.4\nvault:\n  name: fresh\n  timezone: UTC\n  use: personal\n  language: en\nmodules: []\n",
    );
    const env = {
      PATH: process.env["PATH"] ?? "",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "Robin Vale",
      GIT_AUTHOR_EMAIL: "robin@example.invalid",
      GIT_COMMITTER_NAME: "Robin Vale",
      GIT_COMMITTER_EMAIL: "robin@example.invalid",
      GIT_AUTHOR_DATE: "2026-12-01T09:00:00+00:00",
      GIT_COMMITTER_DATE: "2026-12-01T09:00:00+00:00",
    };
    for (const args of [
      ["init", "-q", "-b", "main"],
      ["add", "-A"],
      ["commit", "-q", "-m", "lares: new vault from v0.0.0"],
    ]) {
      const result = Bun.spawnSync(["git", ...args], { cwd: dir, env });
      if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    }
    return { dir, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
